import { expect, test } from "vitest";
import { checkPassword, hashPassword, validPassword } from "../../src/shared/passwords";

test("a password has 8 to 64 keyboard characters without spaces or accents", () => {
  for (const good of ["lan-2026", "a".repeat(64), `Aa1!"#$%&'()*+,-./:;<=>?@[\\]^_\`{|}~`]) expect(good).toMatch(validPassword);
  for (const bad of ["", "lan2026", "a".repeat(65), "lan 20261", " lan-2026", "lan-2026\n", "mậtkhẩu2026", "lan-2026🙂"]) {
    expect(bad).not.toMatch(validPassword);
  }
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
