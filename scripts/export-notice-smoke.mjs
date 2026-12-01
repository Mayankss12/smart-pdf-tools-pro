// A blocked export must always be visible, and the editor must show what is left.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { describeExportAllowance } from "../src/lib/export-entitlement.ts";
import {
  EXPORT_BLOCKED_EVENT,
  announceExportBlocked,
} from "../src/lib/export-notice.ts";
import { resolveExportTier } from "../src/lib/entitlements.ts";

const now = Date.parse("2026-12-01T00:00:00Z");
const status = (overrides = {}) => ({
  canExportClean: true,
  isUnlimited: false,
  burstRemaining: 5,
  cleanExportsRemaining: 8,
  nextExportAt: null,
  burstResetsAt: null,
  windowResetsAt: null,
  ...overrides,
});

// What is left is whichever limit runs out first.
assert.equal(describeExportAllowance(status(), now), "5 exports left");
assert.equal(describeExportAllowance(status({ cleanExportsRemaining: 1 }), now), "1 export left");
assert.equal(describeExportAllowance(status({ isUnlimited: true }), now), null);
assert.equal(
  describeExportAllowance(
    status({ canExportClean: false, burstRemaining: 0, nextExportAt: new Date(now + 135 * 60000).toISOString() }),
    now,
  ),
  "No exports left. Next in 2 h 15 min",
);
assert.equal(describeExportAllowance(status({ canExportClean: false }), now), "No exports left");

// The notice is announced once, with the message and who is asking.
const heard = [];
globalThis.window = new EventTarget();
globalThis.window.addEventListener(EXPORT_BLOCKED_EVENT, (event) => heard.push(event.detail));
announceExportBlocked({ message: "blocked", identityType: "guest" });
assert.deepEqual(heard, [{ message: "blocked", identityType: "guest" }]);
delete globalThis.window;
announceExportBlocked({ message: "no browser", identityType: "guest" }); // must not throw

// An expired paid plan falls back to the free limit, not its old unlimited one.
const expired = "2026-11-01T00:00:00Z";
const future = "2027-01-01T00:00:00Z";
assert.deepEqual(
  resolveExportTier({ tier: "pro", tier_expires_at: expired, daily_export_limit: 999999 }, now),
  { tier: "free", cleanExportLimit: 15 },
);
assert.deepEqual(
  resolveExportTier({ tier: "pro", tier_expires_at: future, daily_export_limit: 999999 }, now),
  { tier: "pro", cleanExportLimit: 999999 },
);
// A limit an admin set on a free account is kept, with or without an old date.
assert.deepEqual(resolveExportTier({ tier: "free", tier_expires_at: expired, daily_export_limit: 3 }, now), { tier: "free", cleanExportLimit: 3 });
assert.deepEqual(resolveExportTier({ tier: "free", daily_export_limit: 0 }, now), { tier: "free", cleanExportLimit: 0 });
assert.deepEqual(resolveExportTier(null, now), { tier: "free", cleanExportLimit: 15 });

// Wiring: every export goes through recordExport, which announces a refusal.
const read = (path) => readFile(new URL(`../src/${path}`, import.meta.url), "utf8");
const hook = await read("hooks/useEntitlement.ts");
assert.equal((hook.match(/announceExportBlocked\(/g) ?? []).length, 2, "refused and failed requests both announce");
assert.match(await read("app/layout.tsx"), /<ExportBlockedNotice \/>/);

// The refusal opens a real window with the forms inside it. Leaving the page, or
// sending the visitor to another tab to sign up, would put unsaved work at risk.
const notice = await read("components/ExportBlockedNotice.tsx");
assert.match(notice, /<dialog/);
assert.match(notice, /showModal\(\)/);
assert.match(notice, /ExportAuthPanel/);
assert.doesNotMatch(notice, /href="\/(signup|login)"/);
const panel = await read("components/auth/ExportAuthPanel.tsx");
assert.match(panel, /<SignupForm onCreated=/);
assert.match(panel, /name="stayOnPage"/);
assert.doesNotMatch(panel, /router\.(push|replace)/);
assert.match(await read("components/auth/SignupForm.tsx"), /if \(onCreated\)/);
assert.match(
  await read("app/actions/auth.ts"),
  /formData\.get\("stayOnPage"\) === "1"[\s\S]*redirect\(redirectTo\)/,
  "signing in from the window must return before the redirect",
);

const editor = await read("app/editor/page.tsx");
assert.match(editor, /prepareEntitledExport\(/, "the editor export must be counted");
assert.match(editor, /toolKey: "editor"/);
assert.match(editor, /describeExportAllowance/);

const batch = await read("components/BatchWorkflowToolClient.tsx");
assert.ok(
  batch.indexOf("applyOperation(bytes, steps[stepIndex]") < batch.indexOf("await recordExport("),
  "batch must count the export only after processing worked",
);

for (const route of ["app/api/entitlements/status/route.ts", "app/api/entitlements/record-export/route.ts"]) {
  assert.match(await read(route), /resolveExportTier\(/, `${route} must use the shared plan rule`);
}

const pricing = await read("app/pricing/page.tsx");
for (const name of ["EXPORT_BURST", "GUEST_EXPORT_ALLOWANCE", "ACCOUNT_EXPORT_ALLOWANCE"]) {
  assert.match(pricing, new RegExp(name), `pricing must state limits from ${name}`);
}

console.log("export-notice smoke passed");
