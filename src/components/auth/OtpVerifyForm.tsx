"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useActionState,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  CheckCircle2,
  Loader2,
  Mail,
  RefreshCw,
} from "lucide-react";

import { requestLoginCodeAction, type ActionResult } from "@/app/actions/auth";
import { getSafeAuthRedirectPath } from "@/lib/auth/otp-flow";
import {
  applyOtpInput,
  emptyOtp,
  OTP_INPUT_LENGTH as OTP_LENGTH,
} from "@/lib/auth/otp-input";
import { useFormSubmitWithoutReset } from "./useFormSubmitWithoutReset";

interface OtpVerifyFormProps {
  readonly email: string;
  readonly redirectTo?: string;
  readonly initialWaitSeconds: number;
}

type VerifyOtpApiResponse = {
  success?: boolean;
  error?: string;
  redirectTo?: string;
};

function maskEmail(email: string) {
  const [localPart = "", domain = ""] = email.split("@");

  if (!domain) return email;

  const visibleCharacters = Math.min(2, localPart.length);
  const maskedCharacters = Math.max(3, localPart.length - visibleCharacters);

  return `${localPart.slice(0, visibleCharacters)}${"•".repeat(
    maskedCharacters,
  )}@${domain}`;
}

async function parseVerifyOtpResponse(response: Response) {
  try {
    return (await response.json()) as VerifyOtpApiResponse;
  } catch {
    return {
      success: false,
      error: "Verification failed. Please try again.",
    };
  }
}

export function OtpVerifyForm({
  email,
  redirectTo,
  initialWaitSeconds,
}: OtpVerifyFormProps) {
  const router = useRouter();
  const safeRedirectTo = getSafeAuthRedirectPath(redirectTo);

  const [digits, setDigits] = useState(emptyOtp);
  const otp = digits.join("");
  const [secondsLeft, setSecondsLeft] = useState(initialWaitSeconds);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);

  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  const [resendState, resendAction, isResending] = useActionState<
    ActionResult | null,
    FormData
  >(requestLoginCodeAction, null);
  const submitResend = useFormSubmitWithoutReset(resendAction);

  // Each accepted request starts a new pause before the next one.
  const [handledResend, setHandledResend] = useState(resendState);
  if (resendState !== handledResend) {
    setHandledResend(resendState);
    if (resendState?.success) setSecondsLeft(resendState.waitSeconds ?? 60);
  }

  useEffect(() => {
    if (secondsLeft <= 0) return undefined;
    const timer = window.setTimeout(() => setSecondsLeft((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [secondsLeft]);

  function focusDigit(index: number) {
    const safeIndex = Math.max(0, Math.min(index, OTP_LENGTH - 1));
    inputRefs.current[safeIndex]?.focus();
    inputRefs.current[safeIndex]?.select();
  }

  function enterDigits(index: number, value: string) {
    const next = applyOtpInput(digits, index, value);
    setDigits(next.digits);
    setVerifyError(null);
    if (next.digits[index] !== "" || value) focusDigit(next.focusIndex);
  }

  function handlePaste(
    index: number,
    event: React.ClipboardEvent<HTMLInputElement>,
  ) {
    event.preventDefault();
    const pasted = event.clipboardData.getData("text").replace(/\D/g, "");
    if (pasted) enterDigits(index, pasted);
  }

  function handleKeyDown(
    index: number,
    event: React.KeyboardEvent<HTMLInputElement>,
  ) {
    if (event.key === "Backspace" && !digits[index] && index > 0) {
      focusDigit(index - 1);
    }

    // Retyping the digit already in the box fires no change event, so move on here.
    if (digits[index] && event.key === digits[index]) {
      event.preventDefault();
      focusDigit(index + 1);
    }

    if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      focusDigit(index - 1);
    }

    if (event.key === "ArrowRight" && index < OTP_LENGTH - 1) {
      event.preventDefault();
      focusDigit(index + 1);
    }
  }

  async function handleVerifySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (otp.length !== OTP_LENGTH || isVerifying) return;

    let signedIn = false;

    setIsVerifying(true);
    setVerifyError(null);

    try {
      const response = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        cache: "no-store",
        credentials: "include",
        body: JSON.stringify({
          email,
          token: otp,
          redirectTo: safeRedirectTo,
        }),
      });

      const payload = await parseVerifyOtpResponse(response);

      if (!response.ok || !payload.success) {
        setVerifyError(payload.error || "Verification failed. Please try again.");
        return;
      }

      signedIn = true;
      router.replace(payload.redirectTo || safeRedirectTo);
      router.refresh();
    } catch {
      setVerifyError("Verification failed. Please try again.");
    } finally {
      // After success the button stays busy until the next page opens.
      if (!signedIn) setIsVerifying(false);
    }
  }

  const isComplete = otp.length === OTP_LENGTH;
  const maskedEmail = maskEmail(email);

  return (
    <div className="space-y-4">
      <div
        role="status"
        className="flex items-start gap-3 rounded-[14px] border border-emerald-200 bg-emerald-50 px-3.5 py-3"
      >
        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
          <Mail aria-hidden="true" size={15} strokeWidth={2.2} />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-bold text-emerald-900">
            Check your email for the code
          </p>
          <p className="mt-0.5 break-words text-xs leading-5 text-emerald-800">
            If an account exists for {maskedEmail}, a six-digit code is on its way.
          </p>
        </div>
      </div>

      <form onSubmit={handleVerifySubmit} className="space-y-4">
        <div>
          <label
            id="otp-label"
            className="mb-2 block text-[0.72rem] font-bold uppercase tracking-[0.08em] text-slate-700"
          >
            6-digit verification code
          </label>

          <div
            role="group"
            aria-labelledby="otp-label"
            aria-describedby="otp-helper"
            className="grid grid-cols-6 gap-1.5 sm:gap-2"
          >
            {Array.from({ length: OTP_LENGTH }).map((_, index) => (
              <input
                key={index}
                ref={(element) => {
                  inputRefs.current[index] = element;
                }}
                type="text"
                inputMode="numeric"
                autoComplete={index === 0 ? "one-time-code" : "off"}
                maxLength={OTP_LENGTH}
                value={digits[index]}
                onChange={(event) => enterDigits(index, event.target.value)}
                onFocus={(event) => event.target.select()}
                onKeyDown={(event) => handleKeyDown(index, event)}
                onPaste={(event) => handlePaste(index, event)}
                disabled={isVerifying}
                aria-invalid={verifyError ? "true" : undefined}
                aria-label={`Verification code digit ${index + 1}`}
                className={`h-[50px] min-w-0 w-full rounded-[13px] border bg-white text-center text-xl font-bold tracking-[-0.04em] text-slate-950 outline-none transition focus:border-violet-600 focus:ring-4 focus:ring-violet-200/60 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 motion-reduce:transition-none ${
                  verifyError ? "border-red-400" : "border-slate-200"
                }`}
              />
            ))}
          </div>

          <p id="otp-helper" className="mt-2 text-xs leading-5 text-slate-500">
            You can paste the full code from your email. Only numbers are accepted.
          </p>
        </div>

        {verifyError ? (
          <div
            role="alert"
            className="rounded-[14px] border border-red-200 bg-red-50 px-3.5 py-3 text-sm font-medium leading-6 text-red-700"
          >
            {verifyError}
          </div>
        ) : null}

        <button
          type="submit"
          disabled={!isComplete || isVerifying}
          aria-busy={isVerifying}
          className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-[14px] bg-[#5f4bc6] px-5 py-3 text-sm font-bold text-white shadow-[0_12px_28px_rgba(74,55,168,0.2)] outline-none transition hover:-translate-y-0.5 hover:bg-[#503db5] focus-visible:ring-4 focus-visible:ring-violet-200 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0 motion-reduce:transform-none motion-reduce:transition-none"
        >
          {isVerifying ? (
            <>
              <Loader2
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
                size={18}
              />
              Verifying code
            </>
          ) : (
            "Verify & sign in"
          )}
        </button>
      </form>

      <div className="border-t border-slate-100 pt-4">
        {resendState?.success ? (
          <div
            role="status"
            className="mb-3 flex items-start gap-2 rounded-[14px] border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm font-medium leading-6 text-emerald-800"
          >
            <CheckCircle2 className="mt-0.5 shrink-0" size={16} />
            <span>{resendState.message}</span>
          </div>
        ) : null}

        {resendState?.success === false ? (
          <p
            role="alert"
            className="mb-3 rounded-[14px] border border-red-200 bg-red-50 px-3 py-2.5 text-sm font-medium text-red-700"
          >
            {resendState.error}
          </p>
        ) : null}

        <form
          action={resendAction}
          onSubmit={submitResend}
          className="flex items-center justify-center gap-2 text-sm"
        >
          <input type="hidden" name="email" value={email} />
          <span className="text-slate-500">Didn&apos;t receive it?</span>
          <button
            type="submit"
            disabled={isResending || isVerifying || secondsLeft > 0}
            className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl px-2 font-bold text-violet-700 outline-none transition hover:bg-violet-50 focus-visible:ring-4 focus-visible:ring-violet-200 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none"
          >
            <RefreshCw
              aria-hidden="true"
              className={
                isResending
                  ? "animate-spin motion-reduce:animate-none"
                  : undefined
              }
              size={14}
            />
            {isResending
              ? "Sending"
              : secondsLeft > 0
                ? `Resend in ${secondsLeft}s`
                : "Resend code"}
          </button>
        </form>
      </div>

      <p className="text-center text-xs text-[var(--text-muted)]">
        Wrong email?{" "}
        <Link
          href="/login"
          className="font-semibold text-[var(--violet-600)] hover:underline"
        >
          Back to login
        </Link>
      </p>
    </div>
  );
}
