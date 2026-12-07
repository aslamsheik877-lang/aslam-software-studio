import assert from "node:assert/strict";
import { test } from "node:test";
import { createSessionToken, digestSessionToken, hashPassword, parseCookies, verifyPassword } from "../src/security.js";

test("password hashes use salted scrypt and verify only the correct password", async () => {
  const first = await hashPassword("a-very-strong-test-password");
  const second = await hashPassword("a-very-strong-test-password");
  assert.notEqual(first, second);
  assert.equal(await verifyPassword("a-very-strong-test-password", first), true);
  assert.equal(await verifyPassword("incorrect-password", first), false);
  assert.equal(await verifyPassword("a-very-strong-test-password", "plaintext"), false);
});

test("password policy rejects short passwords", async () => {
  await assert.rejects(hashPassword("short"), /12 and 256/);
});

test("session tokens are random and only stored as SHA-256 digests", () => {
  const first = createSessionToken();
  const second = createSessionToken();
  assert.notEqual(first, second);
  assert.equal(digestSessionToken(first), digestSessionToken(first));
  assert.notEqual(digestSessionToken(first), first);
});

test("cookie parser safely handles malformed and unrelated cookie values", () => {
  assert.deepEqual(parseCookies("theme=dark; aslam_session=abc123; broken=%E0%A4%A"), {
    theme: "dark",
    aslam_session: "abc123"
  });
});
