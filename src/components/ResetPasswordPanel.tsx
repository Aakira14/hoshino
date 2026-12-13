"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";

const INVALID_LINK_MESSAGE =
  "This password reset link is invalid or has expired. Please request a new one from the login page.";

export default function ResetPasswordPanel() {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [checking, setChecking] = useState(true);
  const [sessionReady, setSessionReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  // Establish the recovery session before allowing a password update.
  // The browser client (PKCE) auto-exchanges the ?code= in the URL on init;
  // getSession() waits for that. If there is still no session and a code is
  // present, exchange it explicitly. Expired/invalid links land on the
  // error state below instead of a usable form.
  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;

    async function init() {
      let { data } = await supabase.auth.getSession();
      let session = data.session;

      const code = new URLSearchParams(window.location.search).get("code");
      if (!session && code) {
        await supabase.auth.exchangeCodeForSession(code).catch(() => undefined);
        ({ data } = await supabase.auth.getSession());
        session = data.session;
        if (session) {
          window.history.replaceState({}, "", window.location.pathname);
        }
      }

      if (cancelled) return;
      setSessionReady(Boolean(session));
      setChecking(false);
    }

    void init();

    const { data: subscription } = supabase.auth.onAuthStateChange((event, session) => {
      if (!cancelled && (event === "PASSWORD_RECOVERY" || session)) {
        setSessionReady(true);
        setChecking(false);
      }
    });

    return () => {
      cancelled = true;
      subscription.subscription.unsubscribe();
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");

    if (password.length < 8) {
      setError("Choose a password with at least 8 characters.");
      return;
    }
    if (password !== confirmation) {
      setError("The passwords don't match.");
      return;
    }

    setBusy(true);
    try {
      const supabase = createClient();
      // Re-validate the recovery session immediately before updating.
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        setSessionReady(false);
        setError(INVALID_LINK_MESSAGE);
        return;
      }

      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;

      // End the recovery session so "Back to login" shows the login page.
      await supabase.auth.signOut().catch(() => undefined);
      setDone(true);
      setPassword("");
      setConfirmation("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't update the password.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-stage">
      <section className="reset-window">
        <div className="window-titlebar"><span>✦ HOSHINO PASSWORD RESET ✦</span><span className="window-controls">— □ ×</span></div>
        <div className="reset-content">
          <p className="eyebrow">ACCOUNT SECURITY</p>
          <h1>Choose a new password</h1>
          <p>Make it unique and keep it somewhere safe.</p>

          {done ? (
            <>
              <p className="form-message form-success">
                Password updated successfully. You can now log in with your new password.
              </p>
              <Link className="pixel-submit reset-login-link" href="/">BACK TO LOGIN ✦</Link>
            </>
          ) : checking ? (
            <p className="form-message">Checking your reset link...</p>
          ) : !sessionReady ? (
            <>
              <p className="form-message form-error">{INVALID_LINK_MESSAGE}</p>
              <Link className="pixel-submit reset-login-link" href="/">BACK TO LOGIN ✦</Link>
            </>
          ) : (
            <form className="auth-form" onSubmit={submit}>
              <label>
                <span>NEW PASSWORD</span>
                <span className="password-input-wrap">
                  <input
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="password-toggle-btn"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? "HIDE" : "SHOW"}
                  </button>
                </span>
              </label>
              <label>
                <span>CONFIRM NEW PASSWORD</span>
                <span className="password-input-wrap">
                  <input
                    type={showConfirmation ? "text" : "password"}
                    autoComplete="new-password"
                    minLength={8}
                    value={confirmation}
                    onChange={(e) => setConfirmation(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="password-toggle-btn"
                    onClick={() => setShowConfirmation((v) => !v)}
                    aria-label={showConfirmation ? "Hide confirm password" : "Show confirm password"}
                  >
                    {showConfirmation ? "HIDE" : "SHOW"}
                  </button>
                </span>
              </label>
              {error && <p className="form-message form-error">{error}</p>}
              <button className="pixel-submit" disabled={busy}>{busy ? "SAVING..." : "SAVE NEW PASSWORD ✦"}</button>
            </form>
          )}
        </div>
      </section>
    </main>
  );
}
