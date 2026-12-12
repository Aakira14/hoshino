"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type Notification = {
  id: string;
  type: string;
  is_read: boolean;
  created_at: string;
  actor_id: string | null;
  related_id: string | null;
};

export default function NotificationBell({ userId }: { userId: string }) {
  const supabase = createClient();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notification[]>([]);
  const unread = items.filter((n) => !n.is_read).length;

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("notifications")
      .select("id,type,is_read,created_at,actor_id,related_id")
      .eq("recipient_id", userId)
      .order("created_at", { ascending: false })
      .limit(20);
    setItems((data as Notification[]) ?? []);
  }, [supabase, userId]);

  useEffect(() => {
    load();
    const channel = supabase
      .channel(`notifications:${userId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `recipient_id=eq.${userId}` }, () => load())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [load, supabase, userId]);

  async function markAll() {
    await supabase.rpc("mark_all_notifications_read");
    load();
  }

  async function markRead(id: string) {
    await supabase.rpc("mark_notification_read", { p_id: id });
    load();
  }

  return (
    <div style={{ position: "relative" }}>
      <button onClick={() => setOpen((v) => !v)}>🔔 {unread > 0 ? unread : ""}</button>
      {open && (
        <div style={{ position: "absolute", right: 0, top: 30, width: 300, background: "#111", color: "#fff", padding: 10, borderRadius: 8, zIndex: 50 }}>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <strong>Notifications</strong>
            <button onClick={markAll}>Mark all read</button>
          </div>
          {items.length === 0 && <p>No notifications</p>}
          {items.map((n) => (
            <div key={n.id} style={{ opacity: n.is_read ? 0.6 : 1, marginTop: 8 }}>
              <div>{n.type}</div>
              <small>{new Date(n.created_at).toLocaleString()}</small>
              {!n.is_read && <button onClick={() => markRead(n.id)}>Mark read</button>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
