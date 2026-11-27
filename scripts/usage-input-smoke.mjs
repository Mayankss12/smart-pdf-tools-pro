// Values a browser sends to the usage endpoints are stored, so they are bounded.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { isAnonymousId } from "../src/lib/anonymous-identity.ts";
import { normalizeToolKey } from "../src/lib/usage-input.ts";

// Both formats the browser really creates stay valid.
assert.ok(isAnonymousId(`anon_${randomUUID()}`));
assert.ok(isAnonymousId(`anon_${Date.now()}_k3j9x0q2ab`));

assert.ok(!isAnonymousId(`anon_${"a".repeat(65)}`), "an oversized id must be rejected");
assert.ok(!isAnonymousId("anon_"));
assert.ok(!isAnonymousId("ip_0123456789abcdef"), "a browser cannot claim a network id");
assert.ok(!isAnonymousId("anon_a b"));
assert.ok(!isAnonymousId(null));
assert.ok(!isAnonymousId(42));

assert.equal(normalizeToolKey("merge"), "merge");
assert.equal(normalizeToolKey("  N-Up-PDF "), "n-up-pdf");
assert.equal(normalizeToolKey("batch-processing"), "batch-processing");
assert.equal(normalizeToolKey("a".repeat(64)), "a".repeat(64));
assert.equal(normalizeToolKey("a".repeat(65)), "unknown");
assert.equal(normalizeToolKey("a".repeat(1_000_000)), "unknown");
assert.equal(normalizeToolKey("merge<script>"), "unknown");
assert.equal(normalizeToolKey(""), "unknown");
assert.equal(normalizeToolKey({ toString: () => "merge" }), "unknown");

console.log("usage-input smoke passed");
