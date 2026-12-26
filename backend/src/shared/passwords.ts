// Tester passwords: chosen by the owner (BE-14), stored only as scrypt hashes
// with their salt and parameters, and compared in constant time.
import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";

const cost = { N: 16384, r: 8, p: 1 }; // about 16 MB and tens of milliseconds per check
const keyLength = 32;

function derive(password: string, salt: Buffer, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, { ...options, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

/** Keyboard characters only: the same accented letter can be typed as different characters on a Mac and an iPhone. */
export const validPassword = /^[!-~]{8,64}$/;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, cost);
  return ["scrypt", cost.N, cost.r, cost.p, salt.toString("base64url"), key.toString("base64url")].join("$");
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  if (![N, r, p].every((n) => Number.isInteger(n) && n !== undefined && n > 0)) return false;
  const salt = Buffer.from(parts[4]!, "base64url");
  const expected = Buffer.from(parts[5]!, "base64url");
  if (salt.length === 0 || expected.length !== keyLength) return false;
  try {
    return timingSafeEqual(await derive(password, salt, { N: N!, r: r!, p: p! }), expected);
  } catch {
    return false; // impossible parameters (for example N not a power of two)
  }
}
