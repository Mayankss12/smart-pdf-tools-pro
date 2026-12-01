import { NextRequest, NextResponse } from "next/server";

import {
  createPasswordRecoveryMarker,
  getPasswordRecoverySecret,
  PASSWORD_RECOVERY_COOKIE,
  PASSWORD_RECOVERY_MAX_AGE_SECONDS,
} from "@/lib/auth/password-recovery";
import { getSafeAuthRedirectPath } from "@/lib/auth/otp-flow";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const error = searchParams.get("error");
  const next = searchParams.get("next") ?? "/dashboard";
  const type = searchParams.get("type");
  const flow = searchParams.get("flow");

  // The error page shows its own wording for these codes and never text from the URL.
  if (error) {
    return NextResponse.redirect(`${origin}/auth/error?error=link-failed`);
  }

  if (!code) {
    return NextResponse.redirect(`${origin}/auth/error?error=link-invalid`);
  }

  const supabase = await createServerSupabaseClient();

  if (!supabase) {
    return NextResponse.redirect(`${origin}/auth/error?error=not-configured`);
  }

  const { data, error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);

  if (exchangeError) {
    return NextResponse.redirect(`${origin}/auth/error?error=link-failed`);
  }

  if (
    type === "recovery" ||
    flow === "password-recovery" ||
    next === "/reset-password"
  ) {
    const secret = getPasswordRecoverySecret();

    if (!secret || !data.user) {
      // The link has already created a session; do not leave it signed in.
      await supabase.auth.signOut({ scope: "local" });
      return NextResponse.redirect(`${origin}/auth/error?error=not-configured`);
    }

    const response = NextResponse.redirect(`${origin}/reset-password`);
    response.cookies.set(
      PASSWORD_RECOVERY_COOKIE,
      createPasswordRecoveryMarker({ userId: data.user.id, secret }),
      {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: PASSWORD_RECOVERY_MAX_AGE_SECONDS,
      },
    );
    return response;
  }

  return NextResponse.redirect(`${origin}${getSafeAuthRedirectPath(next)}`);
}
