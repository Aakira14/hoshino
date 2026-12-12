"use client";

import Image from "next/image";
import { useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

type AuthMode = "login" | "signup" | "reset";

function friendlyError(message: string) {
  const lower = message.toLowerCase();

  if (lower.includes("username") && (lower.includes("duplicate") || lower.includes("unique"))) {
    return "That username is already taken. Try another one.";
  }
  if (lower.includes("invalid login credentials")) {
    return "That email and password combination wasn't recognised.";
  }
  if (lower.includes("email not confirmed")) {
    return "Please confirm your email using the link we sent you.";
  }
  if (lower.includes("user already registered")) {
    return "An account with that email already exists. Try logging in.";
  }
  if (lower.includes("password")) {
    return message;
  }
  return message;
}

export default function AuthPanel() {
  const router = useRouter();
  const [mode, setMode] = useState<AuthMode>("login");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");

    const cleanEmail = email.trim().toLowerCase();

    if (mode === "signup") {
      const cleanUsername = username.trim().toLowerCase();

      if (!/^[a-z0-9_]{3,20}$/.test(cleanUsername)) {
        setError("Username must be 3–20 characters: lowercase letters, numbers or underscores.");
        return;
      }
      if (password.length < 8) {
        setError("Use a password with at least 8 characters.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Your passwords don't match yet.");
        return;
      }
    }

    if (mode === "reset" && !cleanEmail) {
      setError("Enter the email address connected to your account.");
      return;
    }

    setBusy(true);

    try {
      const supabase = createClient();

      if (mode === "signup") {
        const cleanUsername = username.trim().toLowerCase();
        // Use NEXT_PUBLIC_SITE_URL so the confirmation link always uses
        // the correct production domain, not whatever origin the browser sees.
        const siteUrl =
          process.env.NEXT_PUBLIC_SITE_URL ||
          window.location.origin;
        const { data, error: signupError } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            emailRedirectTo: `${siteUrl}/auth/confirm`,
            data: {
              username: cleanUsername,
              avatar_path: "/avatars/penguin.jpg",
              mood: "Just exploring"
            }
          }
        });

        if (signupError) throw signupError;

        if (data.session) {
          router.refresh();
          return;
        }

        setNotice("Your account request is ready! Check your inbox and confirm your email before logging in.");
        setMode("login");
        setPassword("");
        setConfirmPassword("");
      } else if (mode === "login") {
        const { error: loginError } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password
        });

        if (loginError) throw loginError;

        router.refresh();
      } else {
        const { error: resetError } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
          redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`
        });

        if (resetError) throw resetError;

        setNotice("Password reset link sent. Check your inbox, then open the link to choose a new password.");
      }
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Something went wrong. Please try again.";
      setError(friendlyError(message));
    } finally {
      setBusy(false);
    }
  }

  const title = mode === "signup" ? "Create your account" : mode === "reset" ? "Reset password" : "Welcome back";
  const subtitle = mode === "signup"
    ? "Choose your Hoshino username and join the stars."
    : mode === "reset"
      ? "We'll send a password-reset link to your email."
      : "Your little universe of conversations is waiting.";

  return (
    <main className="auth-stage">
      <section className="auth-window">
        <div className="window-titlebar">
          <div className="titlebar-brand">
            <span className="tiny-star">✦</span>
            <span>HOSHINO.EXE</span>
            <span className="titlebar-subtitle">A LITTLE UNIVERSE OF CONVERSATIONS</span>
          </div>
          <span className="window-controls" aria-hidden="true">— □ ×</span>
        </div>

        <div className="auth-layout">
          <aside className="auth-art-panel">
            <div className="auth-art-frame">
              <div className="pixel-moon">☾</div>
              <div className="pixel-cat-wrap">
                <Image src="/avatars/penguin.jpg" alt="Hoshino pixel mascot" width={120} height={120} className="auth-mascot" unoptimized />
              </div>
              <div className="twinkle twinkle-one">✦</div>
              <div className="twinkle twinkle-two">✧</div>
              <div className="twinkle twinkle-three">✦</div>
            </div>
            <div className="art-caption">
              <span className="caption-line">星野 HOSHINO</span>
              <span>Find your people among the stars.</span>
            </div>
            <div className="mini-pixel-row" aria-hidden="true">
              <span>✿</span><span>♡</span><span>✦</span><span>☾</span><span>✧</span>
            </div>
          </aside>

          <section className="auth-form-panel">
            <div className="auth-heading">
              <p className="eyebrow">✦ YOUR SPACE, YOUR PEOPLE ✦</p>
              <h1>{title}</h1>
              <p>{subtitle}</p>
            </div>

            <div className="auth-mode-switch" role="tablist" aria-label="Account options">
              <button type="button" className={mode === "login" ? "mode-active" : ""} onClick={() => { setMode("login"); setError(""); setNotice(""); }}>
                LOG IN
              </button>
              <button type="button" className={mode === "signup" ? "mode-active" : ""} onClick={() => { setMode("signup"); setError(""); setNotice(""); }}>
                CREATE ACCOUNT
              </button>
            </div>

            <form onSubmit={handleSubmit} className="auth-form">
              {mode === "signup" && (
                <label>
                  <span>USERNAME</span>
                  <input
                    autoComplete="username"
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    placeholder="your_star_name"
                    maxLength={20}
                    required
                  />
                  <small>3–20 characters · letters, numbers and _</small>
                </label>
              )}

              <label>
                <span>EMAIL ADDRESS</span>
                <input
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  required
                />
              </label>

              {mode !== "reset" && (
                <label>
                  <span>PASSWORD</span>
                  <input
                    type="password"
                    autoComplete={mode === "signup" ? "new-password" : "current-password"}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder={mode === "signup" ? "At least 8 characters" : "Your password"}
                    minLength={mode === "signup" ? 8 : undefined}
                    required
                  />
                </label>
              )}

              {mode === "signup" && (
                <label>
                  <span>CONFIRM PASSWORD</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    placeholder="Type your password again"
                    minLength={8}
                    required
                  />
                </label>
              )}

              {error && <p className="form-message form-error" role="alert">✕ {error}</p>}
              {notice && <p className="form-message form-success" role="status">✦ {notice}</p>}

              <button className="pixel-submit" type="submit" disabled={busy}>
                {busy ? "PLEASE WAIT..." : mode === "signup" ? "CREATE MY ACCOUNT ✦" : mode === "reset" ? "SEND RESET LINK ✦" : "ENTER HOSHINO ✦"}
              </button>
            </form>

            {mode === "login" && (
              <button className="text-link" type="button" onClick={() => { setMode("reset"); setError(""); setNotice(""); }}>
                Forgot your password?
              </button>
            )}
            {mode === "reset" && (
              <button className="text-link" type="button" onClick={() => { setMode("login"); setError(""); setNotice(""); }}>
                Back to login
              </button>
            )}

            <div className="auth-footnote">
              <span className="footnote-star">✧</span>
              Your password stays private. Hoshino will never email it to you.
            </div>
          </section>
        </div>
        <div className="window-statusbar"><span><i className="status-led" /> AUTHENTICATION PORTAL</span><span>PIXELS, STARS & KINDNESS</span><span>VER. 2.0</span></div>
      </section>
      <div className="desktop-caption">HOSHINO.EXE <span>— your corner of the universe —</span></div>
    </main>
  );
}
