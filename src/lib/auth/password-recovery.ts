import { createHmac, timingSafeEqual } from "node:crypto";

export const PASSWORD_RECOVERY_COOKIE = "pdfmantra-password-recovery";
export const PASSWORD_RECOVERY_MAX_AGE_SECONDS = 15 * 60;

// "<expiry in ms>.<signature>", written only after a reset link is accepted.
const MARKER_PATTERN = /^(\d{1,16})\.([a-f0-9]{64})$/;

export function getPasswordRecoverySecret() {
  return process.env.SUPABASE_SECRET_KEY?.trim() || null;
}

function sign(userId: string, expiresAt: number, secret: string) {
  return createHmac("sha256", secret)
    .update(`password-recovery:${userId}:${expiresAt}`)
    .digest("hex");
}

export function createPasswordRecoveryMarker({
  userId,
  secret,
  now = Date.now(),
}: {
  readonly userId: string;
  readonly secret: string;
  readonly now?: number;
}) {
  const expiresAt = now + PASSWORD_RECOVERY_MAX_AGE_SECONDS * 1000;
  return `${expiresAt}.${sign(userId, expiresAt, secret)}`;
}

// Only says that this browser is in the reset flow, which limits where it can
// go. Changing the password needs verifyPasswordRecoveryMarker.
export function isPasswordRecoveryMarker(value: string | undefined) {
  return Boolean(value && MARKER_PATTERN.test(value));
}

export function verifyPasswordRecoveryMarker({
  value,
  userId,
  secret,
  now = Date.now(),
}: {
  readonly value: string | undefined;
  readonly userId: string;
  readonly secret: string;
  readonly now?: number;
}) {
  const match = value ? MARKER_PATTERN.exec(value) : null;
  if (!match) return false;

  const expiresAt = Number(match[1]);
  if (!(expiresAt > now)) return false;

  return timingSafeEqual(
    Buffer.from(match[2], "hex"),
    Buffer.from(sign(userId, expiresAt, secret), "hex"),
  );
}
