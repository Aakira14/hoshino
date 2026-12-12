"use client";

import { useState } from "react";
import { createClient as createBrowserClient } from "@supabase/supabase-js";

type Props = {
  userEmail: string;
  currentUserId: string;
  onUnlocked: () => void;
  onClose: () => void;
};

export default function ChatLockModal({ userEmail, currentUserId, onUnlocked, onClose }: Props) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function verify() {
    if (!password) return;
    setBusy(true);
    setError(null);

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;

    // Temporary client — does NOT overwrite the existing browser session
    const tempClient = createBrowserClient(url, key, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    });

    const { data, error: signInErr } = await tempClient.auth.signInWithPassword({
      email: userEmail,
      password,
    });

    if (signInErr || !data.user) {
      setError("Incorrect password. Try again.");
      setBusy(false);
      return;
    }

    // Confirm the verified user is actually the current user
    if (data.user.id !== currentUserId) {
      setError("Authentication mismatch.");
      setBusy(false);
      return;
    }

    setBusy(false);
    setPassword("");
    onUnlocked();
  }

  function handleKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") void verify();
  }

  return (
    <div className="modal-backdrop">
      <div className="lock-modal">
        <div className="lock-modal-header">
          <span>🔒 LOCKED CHAT</span>
          <button onClick={onClose} title="Cancel">✕</button>
        </div>
        <div className="lock-modal-body">
          <p className="lock-modal-desc">
            This conversation is locked. Enter your account password to unlock it for this session.
            It will lock again on refresh or logout.
          </p>
          <label className="delete-field">
            <span>YOUR PASSWORD</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={handleKey}
              placeholder="Enter your password"
              autoFocus
              autoComplete="current-password"
            />
          </label>
          {error && <p className="delete-error">{error}</p>}
          <div className="delete-modal-actions">
            <button className="small-pixel-button" onClick={onClose} disabled={busy}>CANCEL</button>
            <button className="pixel-submit compact" onClick={verify} disabled={busy || !password}>
              {busy ? "VERIFYING…" : "UNLOCK ✦"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
