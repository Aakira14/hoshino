"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useMemo } from "react";

export type DisappearingMode = "off" | "after_send" | "after_seen";

export type DisappearingConfig = {
  mode: DisappearingMode;
  duration_seconds: number;
};

type Props = {
  conversationId: string;
  current: DisappearingConfig;
  onClose: () => void;
  onSaved: (cfg: DisappearingConfig) => void;
};

const PRESETS: { label: string; seconds: number }[] = [
  { label: "1 minute",  seconds: 60 },
  { label: "5 minutes", seconds: 300 },
  { label: "1 hour",    seconds: 3600 },
  { label: "6 hours",   seconds: 21600 },
  { label: "24 hours",  seconds: 86400 },
  { label: "7 days",    seconds: 604800 },
  { label: "30 days",   seconds: 2592000 },
];

function secondsToDisplay(s: number): string {
  if (s < 3600)  return `${s / 60} minute${s / 60 !== 1 ? "s" : ""}`;
  if (s < 86400) return `${s / 3600} hour${s / 3600 !== 1 ? "s" : ""}`;
  return `${Math.round(s / 86400)} day${Math.round(s / 86400) !== 1 ? "s" : ""}`;
}

export default function DisappearingSettings({ conversationId, current, onClose, onSaved }: Props) {
  const supabase = useMemo(() => createClient(), []);
  const [mode, setMode] = useState<DisappearingMode>(current.mode);
  const [duration, setDuration] = useState(current.duration_seconds);
  const [customUnit, setCustomUnit] = useState<"minutes" | "hours" | "days">("hours");
  const [customValue, setCustomValue] = useState(24);
  const [useCustom, setUseCustom] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function computeSeconds(): number {
    if (!useCustom) return duration;
    const mult = customUnit === "minutes" ? 60 : customUnit === "hours" ? 3600 : 86400;
    return customValue * mult;
  }

  async function save() {
    const secs = computeSeconds();
    if (mode !== "off" && (secs < 60 || secs > 2592000)) {
      setError("Duration must be between 1 minute and 30 days.");
      return;
    }
    setSaving(true);
    setError(null);
    const { error: rpcErr } = await supabase.rpc("set_disappearing_messages", {
      p_conversation_id: conversationId,
      p_mode: mode,
      p_duration_seconds: mode === "off" ? 86400 : secs,
    });
    setSaving(false);
    if (rpcErr) { setError(rpcErr.message); return; }
    onSaved({ mode, duration_seconds: mode === "off" ? 86400 : secs });
    onClose();
  }

  return (
    <div className="disappearing-panel">
      <div className="disappearing-header">
        <span>⏱ DISAPPEARING MESSAGES</span>
        <button onClick={onClose} title="Close">✕</button>
      </div>

      <div className="disappearing-body">
        <p className="disappearing-note">
          When enabled, new messages will be deleted from the database after the timer expires.
          Existing messages keep their current expiry. Database backups may have separate retention periods.
          This does not prevent screenshots.
        </p>

        <div className="disappearing-modes">
          {(["off","after_send","after_seen"] as DisappearingMode[]).map((m) => (
            <label key={m} className={`disappearing-mode-row ${mode === m ? "mode-selected" : ""}`}>
              <input type="radio" name="mode" value={m} checked={mode === m} onChange={() => setMode(m)} />
              <span>
                {m === "off"        && "Off — messages are kept permanently"}
                {m === "after_send" && "After sending — timer starts when message is sent"}
                {m === "after_seen" && "After first seen — timer starts when recipient reads it"}
              </span>
            </label>
          ))}
        </div>

        {mode !== "off" && (
          <div className="disappearing-duration">
            <div className="disappearing-presets">
              {PRESETS.map((p) => (
                <button
                  key={p.seconds}
                  className={`disappearing-preset ${!useCustom && duration === p.seconds ? "preset-active" : ""}`}
                  onClick={() => { setDuration(p.seconds); setUseCustom(false); }}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <label className={`disappearing-custom-row ${useCustom ? "mode-selected" : ""}`}>
              <input type="checkbox" checked={useCustom} onChange={(e) => setUseCustom(e.target.checked)} />
              <span>Custom duration:</span>
              <input
                type="number"
                min={1}
                max={30}
                value={customValue}
                onChange={(e) => setCustomValue(Math.max(1, parseInt(e.target.value) || 1))}
                className="disappearing-custom-num"
                disabled={!useCustom}
              />
              <select
                value={customUnit}
                onChange={(e) => setCustomUnit(e.target.value as "minutes" | "hours" | "days")}
                className="disappearing-custom-unit"
                disabled={!useCustom}
              >
                <option value="minutes">minutes</option>
                <option value="hours">hours</option>
                <option value="days">days</option>
              </select>
            </label>

            <p className="disappearing-summary">
              New messages will disappear {mode === "after_send" ? "after sending" : "after first seen"}:{" "}
              <strong>{useCustom ? secondsToDisplay(computeSeconds()) : secondsToDisplay(duration)}</strong>
            </p>
          </div>
        )}

        {error && <p className="disappearing-error">⚠ {error}</p>}

        <div className="disappearing-actions">
          <button className="small-pixel-button" onClick={onClose} disabled={saving}>CANCEL</button>
          <button className="pixel-submit compact" onClick={save} disabled={saving}>
            {saving ? "SAVING…" : "SAVE TIMER ✦"}
          </button>
        </div>
      </div>
    </div>
  );
}
