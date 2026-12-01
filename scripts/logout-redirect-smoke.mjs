// The Logout button posts a form. The redirect must make the browser load the
// login page normally: a 307 would repeat the POST there and show a 405 error.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../src/app/logout/route.ts", import.meta.url), "utf8");
const redirects = source.match(/NextResponse\.redirect\([^;]*;/g) ?? [];

assert.ok(redirects.length >= 2, "expected the redirects of the logout route");
for (const redirect of redirects) {
  assert.match(redirect, /,\s*303\s*\)/, `logout must redirect with 303: ${redirect}`);
}

console.log("logout-redirect smoke passed");
