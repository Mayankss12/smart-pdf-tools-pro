// Login with a password OR an emailed code, plus the safety rules around it.
import assert from "node:assert/strict";

import { getSafeAuthRedirectPath } from "../src/lib/auth/otp-flow.ts";

// --- redirect after sign-in must stay on this site ------------------------
const BACKSLASH = String.fromCharCode(92);
for (const hostile of [
  "//evil.example",
  `/${BACKSLASH}evil.example`,
  "/\t/evil.example",
  "/\n/evil.example",
  "/\r/evil.example",
  "/..//evil.example",
  "https://evil.example",
  "javascript:alert(1)",
]) {
  const result = getSafeAuthRedirectPath(hostile);
  assert.equal(
    new URL(result, "https://pdfmantra.in").origin,
    "https://pdfmantra.in",
    `${JSON.stringify(hostile)} must not leave the site (got ${JSON.stringify(result)})`,
  );
  assert.ok(!result.startsWith("//"), `${JSON.stringify(hostile)} became ${result}`);
}
assert.equal(getSafeAuthRedirectPath("/editor?file=1#p2"), "/editor?file=1#p2");
assert.equal(getSafeAuthRedirectPath("/account?tab=settings"), "/account?tab=settings");
assert.equal(getSafeAuthRedirectPath("/login?x=1"), "/dashboard");
assert.equal(getSafeAuthRedirectPath("/tools/../logout"), "/dashboard");

// --- password or code, one step each -------------------------------------
const {
  LOGIN_CODE_SENT_MESSAGE,
  RESEND_WAIT_SECONDS,
  requestLoginCodeFlow,
  signInWithPasswordFlow,
} = await import("../src/lib/auth/login-flow.ts");

function fakeAuth({ passwordError = null, otpError = null } = {}) {
  const calls = [];
  const record = (name, result) => async (input) => {
    calls.push([name, input]);
    return result;
  };
  return {
    calls,
    signInWithPassword: record("signInWithPassword", { error: passwordError }),
    signInWithOtp: record("signInWithOtp", { error: otpError }),
    signOut: record("signOut", { error: null }),
  };
}

const goodPassword = fakeAuth();
assert.deepEqual(
  await signInWithPasswordFlow(goodPassword, { email: "a@example.com", password: "x" }),
  { ok: true },
);
assert.deepEqual(
  goodPassword.calls.map(([name]) => name),
  ["signInWithPassword"],
  "a correct password signs in: no sign-out and no extra emailed code",
);

const badPassword = await signInWithPasswordFlow(
  fakeAuth({ passwordError: { status: 400, code: "invalid_credentials", message: "Invalid login credentials" } }),
  { email: "a@example.com", password: "x" },
);
assert.equal(badPassword.ok, false);
assert.match(badPassword.error, /Invalid email or password/);

const limitedPassword = await signInWithPasswordFlow(
  fakeAuth({ passwordError: { status: 429, code: "over_request_rate_limit", message: "Request rate limit reached" } }),
  { email: "a@example.com", password: "x" },
);
assert.match(limitedPassword.error, /Too many attempts/);

const codeAuth = fakeAuth();
const sent = await requestLoginCodeFlow(codeAuth, "a@example.com");
assert.deepEqual(sent, { ok: true, message: LOGIN_CODE_SENT_MESSAGE, waitSeconds: RESEND_WAIT_SECONDS });
assert.deepEqual(codeAuth.calls, [
  ["signInWithOtp", { email: "a@example.com", options: { shouldCreateUser: false } }],
]);

// The answer must not reveal whether an account exists.
const unknownEmail = await requestLoginCodeFlow(
  fakeAuth({ otpError: { status: 422, code: "otp_disabled", message: "Signups not allowed for otp" } }),
  "nobody@example.com",
);
assert.deepEqual(unknownEmail, sent);

const tooSoon = await requestLoginCodeFlow(
  fakeAuth({ otpError: { status: 429, code: "over_email_send_rate_limit", message: "For security purposes, you can only request this after 42 seconds." } }),
  "a@example.com",
);
// Only a real account gets this pause, so its remaining time must not show.
assert.deepEqual(tooSoon, sent);

// auth-js reports a network failure as status 0: that is not a wrong password.
for (const status of [0, 503, undefined]) {
  const original = console.error;
  console.error = () => {};
  try {
    const offline = await signInWithPasswordFlow(
      fakeAuth({ passwordError: { status, message: "fetch failed" } }),
      { email: "a@example.com", password: "x" },
    );
    assert.match(offline.error, /not responding/, `status ${status}`);
  } finally {
    console.error = original;
  }
}

const logged = [];
const originalError = console.error;
console.error = (...args) => logged.push(JSON.stringify(args));
try {
  const projectLimit = await requestLoginCodeFlow(
    fakeAuth({ otpError: { status: 429, code: "over_email_send_rate_limit", message: "email rate limit exceeded" } }),
    "a@example.com",
  );
  assert.equal(projectLimit.ok, false);
  assert.match(projectLimit.error, /Too many codes/);

  const outage = await requestLoginCodeFlow(
    fakeAuth({ otpError: { status: 500, code: "unexpected_failure", message: "smtp down for a@example.com" } }),
    "a@example.com",
  );
  assert.equal(outage.ok, false);
} finally {
  console.error = originalError;
}
assert.ok(logged.some((line) => line.includes("unexpected_failure")), "failures are logged");
assert.ok(!logged.join(" ").includes("a@example.com"), "logs must not contain the email");

// --- typing in the six code boxes ----------------------------------------
const { applyOtpInput, emptyOtp } = await import("../src/lib/auth/otp-input.ts");
const full = ["1", "2", "3", "4", "5", "6"];

// Typing over a filled box (the browser reports old + new) changes only that box.
assert.deepEqual(applyOtpInput(full, 2, "39"), { digits: ["1", "2", "9", "4", "5", "6"], focusIndex: 3 });
assert.deepEqual(applyOtpInput(full, 2, "93").digits, ["1", "2", "9", "4", "5", "6"]);
assert.deepEqual(applyOtpInput(full, 2, "33").digits, full);
// Clearing a box leaves the others where they are.
assert.deepEqual(applyOtpInput(full, 2, "").digits, ["1", "2", "", "4", "5", "6"]);
assert.deepEqual(applyOtpInput(emptyOtp(), 0, "7"), { digits: ["7", "", "", "", "", ""], focusIndex: 1 });
// A pasted or auto-filled full code always starts at the first box.
assert.deepEqual(applyOtpInput(emptyOtp(), 3, "072 941"), { digits: ["0", "7", "2", "9", "4", "1"], focusIndex: 5 });
assert.deepEqual(applyOtpInput(emptyOtp(), 2, "123").digits, ["", "", "1", "2", "3", ""]);
assert.deepEqual(applyOtpInput(full, 1, "a").digits, full);

// --- password recovery marker --------------------------------------------
const {
  PASSWORD_RECOVERY_MAX_AGE_SECONDS,
  createPasswordRecoveryMarker,
  isPasswordRecoveryMarker,
  verifyPasswordRecoveryMarker,
} = await import("../src/lib/auth/password-recovery.ts");
const now = Date.parse("2026-12-01T00:00:00Z");
const marker = createPasswordRecoveryMarker({ userId: "user-1", secret: "test-secret", now });
const check = (overrides = {}) =>
  verifyPasswordRecoveryMarker({ value: marker, userId: "user-1", secret: "test-secret", now, ...overrides });

assert.ok(isPasswordRecoveryMarker(marker));
assert.equal(check(), true);
assert.equal(check({ userId: "user-2" }), false, "a marker works for one user only");
assert.equal(check({ secret: "other" }), false);
assert.equal(check({ now: now + (PASSWORD_RECOVERY_MAX_AGE_SECONDS + 1) * 1000 }), false);
assert.equal(check({ value: "active" }), false, "the old constant value is not accepted");
assert.equal(isPasswordRecoveryMarker("active"), false);
const [expires, signature] = marker.split(".");
assert.equal(check({ value: `${Number(expires) + 60000}.${signature}` }), false);

console.log("auth-login smoke passed");
