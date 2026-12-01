"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, Mail } from "lucide-react";

import {
  loginWithPasswordAction,
  requestLoginCodeAction,
  type ActionResult,
} from "@/app/actions/auth";
import { getSafeAuthRedirectPath } from "@/lib/auth/otp-flow";
import { AuthButton } from "./AuthButton";
import { AuthInput } from "./AuthInput";
import { useFormSubmitWithoutReset } from "./useFormSubmitWithoutReset";

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const accountCreated = searchParams.get("message") === "account-created";
  const passwordReset = searchParams.get("message") === "password-reset";
  const redirectTo = getSafeAuthRedirectPath(
    searchParams.get("redirectTo") ?? searchParams.get("next"),
  );

  const [passwordState, passwordAction, isSigningIn] = useActionState<
    ActionResult | null,
    FormData
  >(loginWithPasswordAction, null);
  const [codeState, codeAction, isSendingCode] = useActionState<
    ActionResult | null,
    FormData
  >(requestLoginCodeAction, null);
  // Only the answer to the most recent button press is shown.
  const [method, setMethod] = useState<"password" | "code">("password");
  const isPending = isSigningIn || isSendingCode;
  // While a request runs, the previous answer is stale and stays hidden.
  const latest = method === "password" ? passwordState : codeState;
  const state = isPending ? null : latest;

  const formRef = useRef<HTMLFormElement>(null);
  const submitPassword = useFormSubmitWithoutReset(passwordAction);

  function requestCode() {
    if (!formRef.current || isPending) return;
    const data = new FormData(formRef.current);
    setMethod("code");
    startTransition(() => codeAction(data));
  }

  useEffect(() => {
    if (codeState?.success && codeState.email) {
      const params = new URLSearchParams({
        email: codeState.email,
        redirectTo,
        wait: String(codeState.waitSeconds ?? 60),
      });

      router.push(`/login/verify-otp?${params.toString()}`);
    }
  }, [codeState, router, redirectTo]);

  useEffect(() => {
    if (state?.success === false) {
      window.requestAnimationFrame(() => {
        document
          .querySelector<HTMLElement>("[aria-invalid='true'], [role='alert']")
          ?.focus();
      });
    }
  }, [state]);

  return (
    <form
      ref={formRef}
      action={passwordAction}
      onSubmit={(event) => {
        setMethod("password");
        submitPassword(event);
      }}
      className="space-y-4"
    >
      <input type="hidden" name="redirectTo" value={redirectTo} />

      {accountCreated ? (
        <div
          role="status"
          className="flex gap-3 rounded-[14px] border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm font-medium leading-6 text-emerald-800"
        >
          <CheckCircle2 className="mt-0.5 shrink-0" size={17} />
          <span>Account created successfully. Sign in below to continue.</span>
        </div>
      ) : null}

      {passwordReset ? (
        <div
          role="status"
          className="flex gap-3 rounded-[14px] border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm font-medium leading-6 text-emerald-800"
        >
          <CheckCircle2 className="mt-0.5 shrink-0" size={17} />
          <span>Password updated successfully. Sign in with your new password.</span>
        </div>
      ) : null}

      <AuthInput
        name="email"
        label="Email address"
        type="email"
        placeholder="you@example.com"
        autoComplete="email"
        required
        error={state?.success === false && state.field === "email" ? state.error : undefined}
      />

      <AuthInput
        name="password"
        label="Password"
        type="password"
        placeholder="Enter your password"
        autoComplete="current-password"
        required
        error={state?.success === false && state.field === "password" ? state.error : undefined}
      />

      <div className="flex items-center justify-end">
        <Link
          href="/forgot-password"
          className="text-sm font-semibold text-[var(--violet-600)] hover:underline"
        >
          Forgot password?
        </Link>
      </div>

      {state?.success === false && !state.field ? (
        <div
          role="alert"
          tabIndex={-1}
          className="flex gap-3 rounded-[14px] border border-red-200 bg-red-50 px-3.5 py-3 text-sm font-medium leading-6 text-red-700 outline-none focus:ring-4 focus:ring-red-100"
        >
          <AlertCircle className="mt-0.5 shrink-0" size={17} />
          <p>{state.error}</p>
        </div>
      ) : null}

      <AuthButton
        isPending={isSigningIn}
        disabled={isSendingCode}
        label="Sign in"
        pendingLabel="Signing in"
      />

      <div className="flex items-center gap-3 text-xs font-semibold text-slate-400">
        <span className="h-px flex-1 bg-slate-200" />
        or
        <span className="h-px flex-1 bg-slate-200" />
      </div>

      <button
        type="button"
        onClick={requestCode}
        disabled={isPending}
        aria-busy={isSendingCode}
        className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-[14px] border border-violet-200 bg-white px-5 py-3 text-sm font-bold text-violet-700 outline-none transition hover:border-violet-400 hover:bg-violet-50 focus-visible:ring-4 focus-visible:ring-violet-200 disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none"
      >
        {isSendingCode ? (
          <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" size={18} />
        ) : (
          <Mail aria-hidden="true" size={18} />
        )}
        {isSendingCode ? "Sending code" : "Email me a code instead"}
      </button>
    </form>
  );
}
