"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

type Props = {
  userEmail: string;
  onClose: () => void;
};

export default function DeleteAccountModal({ userEmail, onClose }: Props) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit =
    password.length >= 1 && confirmation === "DELETE" && !deleting;

  async function handleDelete() {
    if (!canSubmit) return;
    setDeleting(true);
    setError(null);

    try {
      const res = await fetch("/api/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: password,
          confirmationText: confirmation,
        }),
      });

      const json = (await res.json()) as { success?: boolean; error?: string };

      if (!res.ok || !json.success) {
        setError(json.error ?? "Deletion failed. Please try again.");
        setDeleting(false);
        return;
      }

      // Auth user is gone. Clear any remaining client-side session state
      // then redirect to the login screen.
      const supabase = createClient();
      await supabase.auth.signOut();
      router.refresh();
    } catch {
      setError("A network error occurred. Please try again.");
      setDeleting(false);
    }
  }

  return (
    <div
      className="asset-picker-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !deleting) onClose();
      }}
    >
      <section
        className="delete-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-modal-title"
      >
        <header className="delete-modal-header">
          <span id="delete-modal-title">☾ LEAVING HOSHINO?</span>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            disabled={deleting}
          >
            ×
          </button>
        </header>

        <div className="delete-modal-body">
          <div className="delete-warning-box">
            <p>
              <strong>Your account, username, profile and contact list will be permanently deleted.</strong>
            </p>
            <p>
              Your previously sent messages will remain visible to the other participants.
              Your identity will appear as <strong>Deleted account</strong>.
            </p>
            <p className="delete-final-warning">This action cannot be undone.</p>
          </div>

          <div className="delete-account-info">
            <span>ACCOUNT</span>
            <strong>{userEmail}</strong>
          </div>

          <label className="delete-field">
            <span>CURRENT PASSWORD</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              placeholder="Enter your password"
              disabled={deleting}
            />
          </label>

          <label className="delete-field">
            <span>TYPE <strong>DELETE</strong> TO CONFIRM</span>
            <input
              type="text"
              value={confirmation}
              onChange={(e) => setConfirmation(e.target.value)}
              placeholder="DELETE"
              autoComplete="off"
              disabled={deleting}
            />
          </label>

          {error && (
            <p className="delete-error">⚠ {error}</p>
          )}

          <div className="delete-modal-actions">
            <button
              type="button"
              className="small-pixel-button"
              onClick={onClose}
              disabled={deleting}
            >
              CANCEL
            </button>
            <button
              type="button"
              className="delete-confirm-btn"
              onClick={() => void handleDelete()}
              disabled={!canSubmit}
            >
              {deleting ? "DELETING…" : "PERMANENTLY DELETE ACCOUNT"}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
