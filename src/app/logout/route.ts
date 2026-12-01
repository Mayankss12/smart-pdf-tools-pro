import { NextRequest, NextResponse } from "next/server";

import { isSameSiteStateChangingRequest } from "@/lib/api-security";
import { PASSWORD_RECOVERY_COOKIE } from "@/lib/auth/password-recovery";
import { createServerSupabaseClient } from "@/lib/supabase/server";

// 303 makes the browser open the login page with a normal GET.
async function logout(request: NextRequest) {
  const supabase = await createServerSupabaseClient();

  if (supabase) {
    // Sign out this browser only. Other devices stay signed in.
    await supabase.auth.signOut({ scope: "local" });
  }

  const response = NextResponse.redirect(new URL("/login", request.nextUrl.origin), 303);
  response.cookies.delete(PASSWORD_RECOVERY_COOKIE);
  return response;
}

export async function POST(request: NextRequest) {
  if (!isSameSiteStateChangingRequest(request)) {
    return NextResponse.redirect(new URL("/login", request.nextUrl.origin), 303);
  }

  return logout(request);
}

export async function GET(request: NextRequest) {
  return NextResponse.redirect(new URL("/login", request.nextUrl.origin), 303);
}
