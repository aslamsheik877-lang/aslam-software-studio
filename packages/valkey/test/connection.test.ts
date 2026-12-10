import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createValkeyClient, verifyValkeyConnection } from "../src/client.js";

test("connects to Valkey, verifies PING, and safely round-trips a temporary key", async () => {
  const connectionString = process.env.REDIS_URL;
  assert.ok(connectionString, "REDIS_URL must be set by the test environment");

  const client = createValkeyClient(connectionString);
  const key = `aslam-studio:valkey-foundation:test:${randomUUID()}`;

  try {
    await verifyValkeyConnection(client);
    assert.equal(await client.set(key, "connection-ok", "PX", 5_000, "NX"), "OK");
    assert.equal(await client.get(key), "connection-ok");
  } finally {
    if (client.status === "ready") {
      await client.del(key);
      await client.quit();
    } else {
      client.disconnect();
    }
  }
});
