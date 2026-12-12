"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export default function ResetPasswordPanel() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");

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
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;
      setMessage("Password updated. Taking you back to Hoshino...");
      window.setTimeout(() => router.replace("/"), 1200);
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
          <form className="auth-form" onSubmit={submit}>
            <label><span>NEW PASSWORD</span><input type="password" autoComplete="new-password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
            <label><span>CONFIRM NEW PASSWORD</span><input type="password" autoComplete="new-password" minLength={8} value={confirmation} onChange={(e) => setConfirmation(e.target.value)} required /></label>
            {error && <p className="form-message form-error">{error}</p>}
            {message && <p className="form-message form-success">{message}</p>}
            <button className="pixel-submit" disabled={busy}>{busy ? "SAVING..." : "SAVE NEW PASSWORD ✦"}</button>
          </form>
        </div>
      </section>
    </main>
  );
}
