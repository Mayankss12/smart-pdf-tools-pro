// The health check must notice when the export counter table cannot be read.
import assert from "node:assert/strict";

import { collectOperationalHealth } from "../src/lib/operations/server.ts";

// A stand-in database where every query succeeds except for the named table.
function fakeAdmin({ brokenTable } = {}) {
  const query = (table) => {
    const result =
      table === brokenTable
        ? { data: null, count: null, error: { code: "PGRST205", message: "table not found" } }
        : { data: [], count: 0, error: null };
    const chain = new Proxy(
      {},
      {
        get: (_, property) =>
          property === "then"
            ? (resolve) => resolve(result)
            : () => chain,
      },
    );
    return chain;
  };

  return { from: query, rpc: async () => ({ data: 0, error: null }) };
}

const logged = [];
const originalError = console.error;
console.error = (...args) => logged.push(args.map((arg) => JSON.stringify(arg)).join(" "));

try {
  const healthy = await collectOperationalHealth(fakeAdmin());
  assert.equal(healthy.metrics.schemaConfigured, true);

  const broken = await collectOperationalHealth(fakeAdmin({ brokenTable: "usage_windows" }));
  assert.equal(
    broken.metrics.schemaConfigured,
    false,
    "a missing usage_windows table must fail the health check",
  );
  assert.ok(broken.alerts.length > healthy.alerts.length, "it must raise an alert");
  assert.ok(
    logged.some((line) => line.includes("usage_windows") && line.includes("PGRST205")),
    "the log must name the table and the error code",
  );
} finally {
  console.error = originalError;
}

console.log("health-usage-table smoke passed");
