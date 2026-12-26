# BE-14: Admin: set each tester's password

| Field | Value |
| --- | --- |
| Epic | Backend for testers |
| Release | Testers |
| Estimate | 1 day |
| Depends on | [BE-03](BE-03-admin-create-and-manage-testers.md) |
| Unblocks | None |
| Status | Green |

## User story

As the owner, I want to type a tester's password when I create them or change it, so that I can give them one that is easy to pass on and remember.

## Why

The server makes a random password of 20 characters, which is hard to type on an iPhone. Replaces the generated passwords of BE-03.

## Scope

- A password field next to the username when creating a tester
- **Change password** for a tester opens a small window to type the new one
- Rule: 8 to 64 letters, digits or symbols from a standard keyboard, without spaces or accents
- No generated passwords any more

## Out of scope

- Testers changing their own password
- The owner's own sign-in (Cognito)

## Acceptance criteria

- [x] Given I create a tester with a username and a password, then the tester can sign in with exactly that password
- [x] Given I change a tester's password, then the new one works, and the old one and its tokens stop working at once
- [x] Given a password that is missing, too short, too long, or has spaces or accents, then 400 with the rule, and nothing changes
- [x] Given any of this, then the password is in no response and no log line, and only its hash is stored
- [x] Given I cancel the change, then nothing changes

## Technical notes

- Accents are refused because the same letter can be typed as different characters on a Mac and an iPhone, so a right password could fail
- Guessing stays limited by the lock after 5 wrong passwords (BE-05)

## References

- [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md), [docs/SEQUENCES.md](../docs/SEQUENCES.md)

## Tests

- Vitest: create, change, the rule, no password in responses or logs; a browser check of the page

## Definition of done

- [ ] Implementation plan written first, with the least code change (CLAUDE.md format)
- [ ] Tests written first and seen failing (red) before the implementation; then all green
- [ ] `npm test` passes; `terraform fmt -check` and `terraform validate` pass; CI green
- [ ] Every acceptance criterion above checked by a test or a recorded manual check (after a deploy)
- [ ] No secret in the repo, Terraform state, logs or a response
- [ ] `docs/` updated if the design changed (and the decisions log in `docs/ARCHITECTURE.md`)
