"use client";

import { useActionState, useEffect, useState } from "react";

import { loginWithPasswordAction, type ActionResult } from "@/app/actions/auth";
import { AuthButton } from "./AuthButton";
import { AuthInput } from "./AuthInput";
import { SignupForm } from "./SignupForm";
import { useFormSubmitWithoutReset } from "./useFormSubmitWithoutReset";

type Mode = "signup" | "signin";

// Sign-in that never navigates, so the file waiting to be exported stays open.
function InlineSignInForm({
  email,
  onSignedIn,
}: {
  readonly email: string;
  readonly onSignedIn: () => void;
}) {
  const [state, action, isPending] = useActionState<ActionResult | null, FormData>(
    loginWithPasswordAction,
    null,
  );
  const submit = useFormSubmitWithoutReset(action);

  useEffect(() => {
    if (state?.success) onSignedIn();
  }, [state, onSignedIn]);

  const fieldError = (name: string) =>
    state?.success === false && state.field === name ? state.error : undefined;

  return (
    <form action={action} onSubmit={submit} className="space-y-3.5">
      <input type="hidden" name="stayOnPage" value="1" />
      <AuthInput
        name="email"
        label="Email address"
        type="email"
        placeholder="you@example.com"
        autoComplete="email"
        defaultValue={email}
        required
        error={fieldError("email")}
      />
      <AuthInput
        name="password"
        label="Password"
        type="password"
        placeholder="Enter your password"
        autoComplete="current-password"
        required
        error={fieldError("password")}
      />
      <p className="text-right">
        <a
          href="/forgot-password"
          target="_blank"
          rel="noopener"
          className="text-sm font-semibold text-[var(--violet-600)] hover:underline"
        >
          Forgot password? (opens a new tab)
        </a>
      </p>
      {state?.success === false && !state.field ? (
        <p
          role="alert"
          className="rounded-[14px] border border-red-200 bg-red-50 px-3.5 py-3 text-sm font-medium leading-6 text-red-700"
        >
          {state.error}
        </p>
      ) : null}
      <AuthButton isPending={isPending} label="Sign in" pendingLabel="Signing in" />
    </form>
  );
}

export function ExportAuthPanel({
  onSignedIn,
}: {
  readonly onSignedIn: () => void;
}) {
  const [mode, setMode] = useState<Mode>("signup");
  // Set once an account has been created here; sign-in then starts filled in.
  const [createdEmail, setCreatedEmail] = useState<string | null>(null);

  const created = useState(() => (email: string) => {
    setCreatedEmail(email);
    setMode("signin");
  })[0];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-1 rounded-[16px] bg-slate-100 p-1">
        {(
          [
            ["signup", "Sign up free"],
            ["signin", "Sign in"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            onClick={() => setMode(value)}
            className={`min-h-10 rounded-[12px] text-sm font-bold outline-none transition focus-visible:ring-4 focus-visible:ring-violet-200 ${
              mode === value ? "bg-white text-violet-700 shadow-sm" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {createdEmail !== null && mode === "signin" ? (
        <p
          role="status"
          className="rounded-[14px] border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm font-medium leading-6 text-emerald-800"
        >
          Account created. Sign in below to continue.
        </p>
      ) : null}

      {mode === "signup" ? (
        <SignupForm onCreated={created} />
      ) : (
        <InlineSignInForm email={createdEmail ?? ""} onSignedIn={onSignedIn} />
      )}
    </div>
  );
}
