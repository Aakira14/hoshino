import { NextRequest, NextResponse } from "next/server";
import { createClient as createServerClient } from "@/lib/supabase/server";
import { createClient } from "@supabase/supabase-js";
import { getAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

// Allowed origin for CSRF check — matches the app's own origin.
function isAllowedOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try {
    const originHost = new URL(origin).host;
    return originHost === host;
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  // ── CSRF guard ────────────────────────────────────────────────────────────
  if (!isAllowedOrigin(request)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // ── Parse body ────────────────────────────────────────────────────────────
  let currentPassword: string;
  let confirmationText: string;
  try {
    const body = (await request.json()) as Record<string, unknown>;
    currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
    confirmationText = typeof body.confirmationText === "string" ? body.confirmationText : "";
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  if (!currentPassword) {
    return NextResponse.json({ error: "Current password is required" }, { status: 400 });
  }
  if (confirmationText !== "DELETE") {
    return NextResponse.json({ error: 'Type exactly DELETE to confirm' }, { status: 400 });
  }

  // ── Verify session via SSR client ─────────────────────────────────────────
  const supabase = await createServerClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();

  if (userError || !user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const userId = user.id;
  const userEmail = user.email;

  if (!userEmail) {
    return NextResponse.json({ error: "Account has no email address" }, { status: 400 });
  }

  // ── Reauthenticate with password ──────────────────────────────────────────
  // Use a temporary client that does NOT touch the user's browser session.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;

  const tempClient = createClient(url, publishableKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });

  const { data: signInData, error: signInError } = await tempClient.auth.signInWithPassword({
    email: userEmail,
    password: currentPassword,
  });

  if (signInError || !signInData.user) {
    return NextResponse.json({ error: "Incorrect password" }, { status: 401 });
  }

  // Confirm the reauthenticated user matches the session user
  if (signInData.user.id !== userId) {
    return NextResponse.json({ error: "Authentication mismatch" }, { status: 403 });
  }

  // Sign out the temp client immediately — do not leave a dangling session
  await tempClient.auth.signOut();

  // ── Delete the Auth user (permanent, hard delete) ─────────────────────────
  // The database trigger (hoshino_anonymize_conversations_before_user_delete)
  // fires BEFORE the row is deleted, anonymizing direct_key values.
  // Then ON DELETE CASCADE removes the profile and contacts.
  // ON DELETE SET NULL nullifies conversation_members.user_id and messages.sender_id.
  const adminClient = getAdminClient();
  const { error: deleteError } = await adminClient.auth.admin.deleteUser(userId, false);

  if (deleteError) {
    return NextResponse.json(
      { error: "Account deletion failed. Please try again." },
      { status: 500 }
    );
  }

  // ── Clear SSR session cookies ─────────────────────────────────────────────
  // Best-effort: if this fails the Auth user is already gone, so the next
  // request will find no valid session and redirect to login anyway.
  try {
    await supabase.auth.signOut();
  } catch {
    // Intentionally swallowed — deletion already succeeded.
  }

  // Return no-store so the browser does not cache this response.
  return NextResponse.json(
    { success: true },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    }
  );
}
