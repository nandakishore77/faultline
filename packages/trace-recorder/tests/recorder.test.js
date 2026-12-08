import test from "node:test";
import assert from "node:assert/strict";
import { extractSchema, redactPayload } from "../src/index.js";

test("extractSchema extracts nested object and array contracts", () => {
  const schema = extractSchema({
    id: 1,
    active: true,
    tags: ["chaos"],
    nested: { code: "OK" },
  });
  assert.deepEqual(schema, {
    id: "number",
    active: "boolean",
    tags: ["string"],
    nested: { code: "string" },
  });
});

test("redactPayload masks sensitive keys recursively", () => {
  const out = redactPayload({
    user: "nanda",
    password: "my-secret-password",
    nested: { api_key: "fl_live_123", safe: 42 },
  });
  assert.equal(out.user, "nanda");
  assert.equal(out.password, "[REDACTED]");
  assert.equal(out.nested.api_key, "[REDACTED]");
  assert.equal(out.nested.safe, 42);
});
