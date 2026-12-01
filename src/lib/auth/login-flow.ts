// Sign-in is one step: a password, or a code sent to the email address.

export const RESEND_WAIT_SECONDS = 60;

// The same answer whether or not an account exists for the address.
export const LOGIN_CODE_SENT_MESSAGE =
  "If an account exists for this email, a six-digit code is on its way.";

const TOO_MANY_ATTEMPTS = "Too many attempts. Please wait a few minutes before trying again.";

type ProviderError = {
  readonly status?: number;
  readonly code?: string;
  readonly message?: string;
};

type ProviderResult = Promise<{ error: ProviderError | null }>;

export type LoginAuthClient = {
  signInWithPassword(input: { email: string; password: string }): ProviderResult;
  signInWithOtp(input: {
    email: string;
    options: { shouldCreateUser: boolean };
  }): ProviderResult;
};

export type PasswordSignInResult = { ok: true } | { ok: false; error: string };

export type LoginCodeResult =
  | { ok: true; message: string; waitSeconds: number }
  | { ok: false; error: string };

// Never log the address or the provider's message, which can repeat it.
function logAuthFailure(step: string, error: ProviderError) {
  console.error(`Sign-in step failed: ${step}`, {
    status: error.status ?? null,
    code: error.code ?? null,
  });
}

export async function signInWithPasswordFlow(
  auth: LoginAuthClient,
  input: { email: string; password: string },
): Promise<PasswordSignInResult> {
  const { error } = await auth.signInWithPassword(input);

  if (!error) return { ok: true };

  if (error.status === 429) return { ok: false, error: TOO_MANY_ATTEMPTS };

  // Anything but a 4xx answer (including status 0 for a network failure) is not
  // a verdict on the password.
  if (!error.status || error.status >= 500) {
    logAuthFailure("password", error);
    return { ok: false, error: "Sign-in is not responding. Please try again." };
  }

  return {
    ok: false,
    error: "Invalid email or password. You can also ask for an email code instead.",
  };
}

export async function requestLoginCodeFlow(
  auth: LoginAuthClient,
  email: string,
): Promise<LoginCodeResult> {
  const sent = {
    ok: true,
    message: LOGIN_CODE_SENT_MESSAGE,
    waitSeconds: RESEND_WAIT_SECONDS,
  } as const;

  const { error } = await auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false },
  });

  if (!error) return sent;

  const message = error.message?.toLowerCase() ?? "";

  // No account for this address. Saying so would reveal who has an account.
  if (error.code === "otp_disabled" || message.includes("signups not allowed")) {
    return sent;
  }

  // The per-address pause only happens for real accounts, so it must look exactly
  // like every other answer. The time left is deliberately not passed on.
  if (/only request this (?:once every|after) \d+ seconds?/.test(message)) return sent;

  logAuthFailure("email code", error);

  if (error.status === 429) {
    return {
      ok: false,
      error: "Too many codes have been requested. Please wait a few minutes and try again.",
    };
  }

  return { ok: false, error: "We could not send a code. Please try again." };
}
