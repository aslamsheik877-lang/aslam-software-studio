import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { extractWhatsAppMessage, verifyWhatsAppSignature } from "../src/whatsapp-webhook.js";

test("WhatsApp signature verification accepts a correct HMAC and rejects a wrong one", () => {
  const secret = "app-secret-not-real";
  const body = Buffer.from(JSON.stringify({ hello: "world" }));
  const good = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  assert.equal(verifyWhatsAppSignature(body, good, secret), true);
  assert.equal(verifyWhatsAppSignature(body, good.replace(/.$/, "0"), secret), false);
  assert.equal(verifyWhatsAppSignature(body, undefined, secret), false);
  assert.equal(verifyWhatsAppSignature(body, "sha256=nothex", secret), false);
});

test("extractWhatsAppMessage reads a text message", () => {
  const message = extractWhatsAppMessage({
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                { id: "wamid.ABC123", from: "919000000000", type: "text", text: { body: "Hello studio" } }
              ]
            }
          }
        ]
      }
    ]
  });
  assert.deepEqual(message, { messageId: "wamid.ABC123", from: "919000000000", text: "Hello studio" });
});

test("extractWhatsAppMessage ignores statuses and unsupported types", () => {
  assert.equal(
    extractWhatsAppMessage({
      entry: [{ changes: [{ value: { statuses: [{ id: "wamid.1", status: "delivered" }] } }] }]
    }),
    null
  );
  assert.equal(
    extractWhatsAppMessage({
      entry: [
        {
          changes: [
            { value: { messages: [{ id: "wamid.2", from: "919000000000", type: "image" }] } }
          ]
        }
      ]
    }),
    null
  );
});
