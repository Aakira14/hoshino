import { type EmailOtpType } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/**
 * PKCE token-hash confirmation handler.
 *
 * Supabase sends a confirmation email whose link looks like:
 *   https://yourdomain.com/auth/confirm?token_hash=xxxx&type=email&next=/
 *
 * This route:
 *   1. Reads token_hash + type from the query string.
 *   2. Calls verifyOtp() — this works cross-browser/cross-device because
 *      the token is in the URL, not tied to a browser's PKCE code verifier.
 *   3. Writes the resulting session into server-side cookies.
 *   4. Redirects the user to the dashboard (/).
 *
 * On failure, redirects to /?auth=confirm-error so the UI can show a message.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin, host } = new URL(request.url);

  const token_hash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;

  // Validate the "next" redirect — must be same-origin, no open redirect.
  const rawNext = searchParams.get("next") ?? "/";
  const target = URL.canParse(rawNext, origin) ? new URL(rawNext, origin) : null;
  const next =
    target &&
    ["http:", "https:"].includes(target.protocol) &&
    target.host === host &&
    !target.pathname.startsWith("//")
      ? `${target.pathname}${target.search}${target.hash}`
      : "/";

  // Both parameters are required.
  if (!token_hash || !type) {
    return NextResponse.redirect(new URL("/?auth=confirm-error", origin));
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    return NextResponse.redirect(new URL("/?auth=confirm-error", origin));
  }

  // Capture cookies set during verifyOtp so they are carried on the redirect response.
  const pendingCookies: { name: string; value: string; options: any }[] = [];
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        pendingCookies.push(...cookiesToSet);
      },
    },
  });

  const { error } = await supabase.auth.verifyOtp({
    type,
    token_hash,
  });

  if (error) {
    console.error("[auth/confirm] verifyOtp error:", error.message);
    return NextResponse.redirect(new URL("/?auth=confirm-error", origin));
  }

  const response = NextResponse.redirect(new URL(next, origin));
  pendingCookies.forEach(({ name, value, options }) => {
    response.cookies.set(name, value, options);
  });
  return response;
}
