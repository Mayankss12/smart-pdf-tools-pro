"use client";

import { useActionState } from "react";

import { resetPasswordAction, type ActionResult } from "@/app/actions/auth";
import { AuthButton } from "./AuthButton";
import { AuthInput } from "./AuthInput";
import { useFormSubmitWithoutReset } from "./useFormSubmitWithoutReset";

export function ResetPasswordForm() {
  const [state, action, isPending] = useActionState<ActionResult | null, FormData>(
    resetPasswordAction,
    null,
  );
  const submit = useFormSubmitWithoutReset(action);

  return (
    <form action={action} onSubmit={submit} className="space-y-4">
      <AuthInput
        name="password"
        label="New password"
        type="password"
        placeholder="At least 8 characters"
        autoComplete="new-password"
        required
        error={state?.success === false && state.field === "password" ? state.error : undefined}
      />
      <AuthInput
        name="confirmPassword"
        label="Confirm new password"
        type="password"
        placeholder="Re-enter your new password"
        autoComplete="new-password"
        required
        error={state?.success === false && state.field === "confirmPassword" ? state.error : undefined}
      />
      {state?.success === false && !state.field ? (
        <div
          role="alert"
          className="rounded-[14px] border border-red-200 bg-red-50 px-3.5 py-3 text-sm font-medium leading-6 text-red-700"
        >
          {state.error}
        </div>
      ) : null}
      <AuthButton
        isPending={isPending}
        label="Set new password"
        pendingLabel="Updating password"
      />
    </form>
  );
}
