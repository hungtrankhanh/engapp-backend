import { expect, test } from "vitest";
import { checkPassword, hashPassword, newPassword } from "../../src/shared/passwords";

test("a new password has 20 characters from the unambiguous alphabet, different each time", () => {
  const passwords = Array.from({ length: 50 }, newPassword);
  for (const password of passwords) expect(password).toMatch(/^[A-HJ-NP-Za-km-z2-9]{20}$/);
  expect(new Set(passwords).size).toBe(50);
});

test("the hash holds scrypt parameters and salt, not the password; the right password matches, a wrong one doesn't", async () => {
  const hash = await hashPassword("Correct-Horse-42");
  expect(hash).toMatch(/^scrypt\$\d+\$\d+\$\d+\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
  expect(hash).not.toContain("Correct-Horse-42");
  expect(await hashPassword("Correct-Horse-42")).not.toBe(hash);
  expect(await checkPassword("Correct-Horse-42", hash)).toBe(true);
  expect(await checkPassword("correct-horse-42", hash)).toBe(false);
  expect(await checkPassword("", hash)).toBe(false);
});

test.each(["", "plain", "scrypt$1$2$3$abc", "bcrypt$16384$8$1$c2FsdA$aGFzaA", "scrypt$x$8$1$c2FsdA$aGFzaA"])(
  "a malformed hash never matches (%s)",
  async (stored) => {
    expect(await checkPassword("anything", stored)).toBe(false);
  },
);
