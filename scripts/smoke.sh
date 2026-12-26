#!/usr/bin/env bash
# End-to-end check of a deployed backend (BE-10). Costs a fraction of a cent: two tiny Gemini calls.
# Run it only after saving a Gemini key and creating a test tester in the admin page.
#
#   PROXY_URL=https://….lambda-url.ap-southeast-1.on.aws TESTER_USERNAME=smoke scripts/smoke.sh
#
# The password is asked for (hidden) unless TESTER_PASSWORD is set. Nothing secret is printed:
# the token lives only in a temporary file that is deleted on exit.
set -euo pipefail

: "${PROXY_URL:?Set PROXY_URL to the ai_proxy_url output (terraform output ai_proxy_url)}"
: "${TESTER_USERNAME:?Set TESTER_USERNAME to a tester created in the admin page}"
MODEL="${SMOKE_MODEL:-gemini-3.5-flash-lite}"
URL="${PROXY_URL%/}"
if [[ -z "${TESTER_PASSWORD:-}" ]]; then
  read -r -s -p "Password for ${TESTER_USERNAME}: " TESTER_PASSWORD
  echo
fi

work="$(mktemp -d)"
chmod 700 "$work"
trap 'rm -rf "$work"' EXIT
failures=0
run_id="smoke-$(date +%s)-$RANDOM"

# check NAME EXPECTED_STATUS [curl args…]: prints PASS or FAIL with the request ID for the logs.
check() {
  local name="$1" expected="$2" id
  shift 2
  id="${run_id}-$((++step))"
  local status
  status="$(curl -sS -o "$work/body" -D "$work/headers" -w '%{http_code}' -H "x-request-id: ${id}" "$@" || echo 000)"
  if [[ "$status" == "$expected" ]]; then
    echo "PASS  ${name} (${status}, request ${id})"
    return 0
  fi
  echo "FAIL  ${name}: expected ${expected}, got ${status} (request ${id}; find it with the saved query engapp/one-request)"
  failures=$((failures + 1))
  return 1
}
step=0
json_text() { printf '%s' "$1" | sed 's/[\\"]/\\&/g'; } # a password may hold a quote or a backslash
json_body() { printf '{"username":"%s","password":"%s"}' "$(json_text "$1")" "$(json_text "$2")"; }

if check "health" 200 "$URL/health"; then
  grep -qi '^x-request-id:' "$work/headers" || { echo "FAIL  health: no x-request-id header"; failures=$((failures + 1)); }
fi

check "wrong password is refused" 401 -X POST "$URL/auth/login" -H 'content-type: application/json' \
  --data-binary "$(json_body "$TESTER_USERNAME" "not-the-password-0000")" || true

if check "sign in" 200 -X POST "$URL/auth/login" -H 'content-type: application/json' \
  --data-binary "$(json_body "$TESTER_USERNAME" "$TESTER_PASSWORD")"; then
  token="$(sed -n 's/.*"token":"\([^"]*\)".*/\1/p' "$work/body")"
  printf 'authorization: Bearer %s\n' "$token" > "$work/auth"
  unset token
  chmod 600 "$work/auth"

  check "model not on the allowlist is refused" 404 -X POST -H @"$work/auth" -H 'content-type: application/json' \
    "$URL/ai/gemini/v1beta/models/not-a-model:generateContent" --data-binary '{"contents":[]}' || true

  ask='{"contents":[{"role":"user","parts":[{"text":"Reply with the single word OK."}]}],"generationConfig":{"maxOutputTokens":5}}'
  check "Gemini call" 200 -X POST -H @"$work/auth" -H 'content-type: application/json' \
    "$URL/ai/gemini/v1beta/models/${MODEL}:generateContent" --data-binary "$ask" || true

  if check "Gemini streamed call" 200 -N -X POST -H @"$work/auth" -H 'content-type: application/json' \
    "$URL/ai/gemini/v1beta/models/${MODEL}:streamGenerateContent?alt=sse" --data-binary "$ask"; then
    grep -q '^data:' "$work/body" || { echo "FAIL  Gemini streamed call: no server-sent events in the reply"; failures=$((failures + 1)); }
  fi
fi

if [[ "$failures" -eq 0 ]]; then
  echo "All checks passed."
else
  echo "${failures} check(s) failed."
  exit 1
fi
