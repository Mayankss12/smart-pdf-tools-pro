"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";

import {
  requestLoginCodeFlow,
  signInWithPasswordFlow,
} from "@/lib/auth/login-flow";
import {
  getSafeAuthRedirectPath,
  normalizeAuthEmail,
} from "@/lib/auth/otp-flow";
import {
  getPasswordRecoverySecret,
  PASSWORD_RECOVERY_COOKIE,
  verifyPasswordRecoveryMarker,
} from "@/lib/auth/password-recovery";
import { getSiteUrl } from "@/lib/site-url";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export type ActionResult =
  | { success: true; message?: string; email?: string; waitSeconds?: number }
  | { success: false; error: string; field?: string };

const signupSchema = z
  .object({
    fullName: z.string().min(2, "Full name must be at least 2 characters").max(100),
    email: z.string().email("Please enter a valid email address"),
    phone: z.string().optional(),
    password: z.string().min(8, "Password must be at least 8 characters"),
    confirmPassword: z.string(),
    acceptTerms: z.literal("on", {
      errorMap: () => ({
        message: "You must accept the Terms & Privacy Policy",
      }),
    }),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

const passwordLoginSchema = z.object({
  email: z.string().email("Please enter a valid email address"),
  password: z.string().min(1, "Password is required"),
});

const resetPasswordSchema = z
  .object({
    password: z.string().min(8, "Password must be at least 8 characters"),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

// Only the error's type is logged: messages can repeat what the user typed.
function logActionFailure(step: string, error: unknown) {
  console.error(`Auth action failed: ${step}`, {
    name: error instanceof Error ? error.name : typeof error,
  });
}

function getFirstValidationError(error: z.ZodError): { message: string; field?: string } {
  const firstError = error.errors[0];

  return {
    message: firstError?.message ?? "Invalid form input.",
    field: typeof firstError?.path[0] === "string" ? firstError.path[0] : undefined,
  };
}

async function getConfiguredServerClient(): Promise<Awaited<ReturnType<typeof createServerSupabaseClient>>> {
  const supabase = await createServerSupabaseClient();

  if (!supabase) {
    throw new Error("Supabase is not configured.");
  }

  return supabase;
}

export async function signupAction(
  _prevState: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const raw = {
    fullName: formData.get("fullName"),
    email: formData.get("email"),
    phone: formData.get("phone") || undefined,
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
    acceptTerms: formData.get("acceptTerms"),
  };

  const parsed = signupSchema.safeParse(raw);

  if (!parsed.success) {
    const firstError = getFirstValidationError(parsed.error);
    return { success: false, error: firstError.message, field: firstError.field };
  }

  const { fullName, phone, password } = parsed.data;
  const email = normalizeAuthEmail(parsed.data.email);

  try {
    const supabase = await getConfiguredServerClient();

    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          phone: phone || null,
        },
      },
    });

    if (error) {
      const lowerMessage = error.message.toLowerCase();

      if (lowerMessage.includes("already registered") || lowerMessage.includes("user already exists")) {
        return {
          success: false,
          error: "An account with this email already exists. Try logging in or use Forgot Password.",
          field: "email",
        };
      }

      return { success: false, error: "Unable to create account. Please try again." };
    }

    return { success: true, message: "Account created successfully. Please log in.", email };
  } catch {
    return { success: false, error: "Authentication service is not configured yet." };
  }
}

export async function loginWithPasswordAction(
  _prevState: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const parsed = passwordLoginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    const firstError = getFirstValidationError(parsed.error);
    return { success: false, error: firstError.message, field: firstError.field };
  }

  const redirectTo = getSafeAuthRedirectPath(formData.get("redirectTo"));

  try {
    const supabase = await getConfiguredServerClient();
    const result = await signInWithPasswordFlow(supabase.auth, {
      email: normalizeAuthEmail(parsed.data.email),
      password: parsed.data.password,
    });

    if (result.ok === false) {
      return { success: false, error: result.error };
    }

    // Signing in from the export window: redirecting would drop unsaved work.
    if (formData.get("stayOnPage") === "1") {
      return { success: true, email: normalizeAuthEmail(parsed.data.email) };
    }

    revalidatePath("/", "layout");
  } catch (error) {
    logActionFailure("password sign-in", error);
    return { success: false, error: "Sign-in is not available right now. Please try again." };
  }

  // redirect() works by throwing, so it stays outside the try block.
  redirect(redirectTo);
}

// Sends the first code and every resend.
export async function requestLoginCodeAction(
  _prevState: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const email = normalizeAuthEmail(formData.get("email")?.toString() ?? "");

  if (!z.string().email().safeParse(email).success) {
    return { success: false, error: "Please enter a valid email address.", field: "email" };
  }

  try {
    const supabase = await getConfiguredServerClient();
    const result = await requestLoginCodeFlow(supabase.auth, email);

    if (result.ok === false) {
      return { success: false, error: result.error };
    }

    return {
      success: true,
      message: result.message,
      email,
      waitSeconds: result.waitSeconds,
    };
  } catch (error) {
    logActionFailure("email sign-in request", error);
    return { success: false, error: "We could not send a code. Please try again." };
  }
}

export async function forgotPasswordAction(
  _prevState: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const email = normalizeAuthEmail(formData.get("email")?.toString() ?? "");

  if (!z.string().email().safeParse(email).success) {
    return { success: false, error: "Please enter a valid email address.", field: "email" };
  }

  try {
    const supabase = await getConfiguredServerClient();

    const callbackUrl = new URL("/auth/callback", getSiteUrl());
    callbackUrl.searchParams.set("flow", "password-recovery");
    callbackUrl.searchParams.set("next", "/reset-password");

    await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: callbackUrl.toString(),
    });
  } catch {
    // Keep response generic so email existence is never exposed.
  }

  return {
    success: true,
    message: "If an account exists with this email, you will receive a password reset link shortly.",
  };
}

export async function resetPasswordAction(
  _prevState: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const raw = {
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  };

  const parsed = resetPasswordSchema.safeParse(raw);

  if (!parsed.success) {
    const firstError = getFirstValidationError(parsed.error);
    return { success: false, error: firstError.message, field: firstError.field };
  }

  try {
    const cookieStore = await cookies();
    const supabase = await getConfiguredServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const secret = getPasswordRecoverySecret();

    if (
      !user ||
      !secret ||
      !verifyPasswordRecoveryMarker({
        value: cookieStore.get(PASSWORD_RECOVERY_COOKIE)?.value,
        userId: user.id,
        secret,
      })
    ) {
      return {
        success: false,
        error: "This password reset session is invalid or has expired. Request a new reset link.",
      };
    }

    const { error } = await supabase.auth.updateUser({
      password: parsed.data.password,
    });

    if (error) {
      return { success: false, error: "Failed to update password. Your reset link may have expired." };
    }

    // All sessions end here, on every device.
    await supabase.auth.signOut();
    cookieStore.delete(PASSWORD_RECOVERY_COOKIE);
  } catch (error) {
    logActionFailure("password reset", error);
    return { success: false, error: "Unable to update the password right now. Please try again." };
  }

  // Redirect from the server: with the session gone, this page would re-render as
  // "Reset link expired" before the form could show that it worked.
  redirect("/login?message=password-reset");
}

export async function logoutAction(): Promise<void> {
  const cookieStore = await cookies();
  const supabase = await createServerSupabaseClient();

  if (supabase) {
    // Sign out this browser only. Other devices stay signed in.
    await supabase.auth.signOut({ scope: "local" });
  }

  cookieStore.delete(PASSWORD_RECOVERY_COOKIE);

  redirect("/login");
}
