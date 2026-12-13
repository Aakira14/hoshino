"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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
  const supabase = useMemo(() => createClient(), []);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [actionError, setActionError] = useState("");

  const load = useCallback(async () => {
    const [listRes, countRes] = await Promise.all([
      supabase
        .from("notifications")
        .select("id,type,is_read,created_at,actor_id,related_id")
        .eq("recipient_id", userId)
        .eq("is_read", false)
        .order("created_at", { ascending: false })
        .limit(20),
      supabase
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("recipient_id", userId)
        .eq("is_read", false),
    ]);
    const rows = (listRes.data as Notification[]) ?? [];
    setItems(rows);
    setUnreadCount(countRes.count ?? rows.length);
  }, [supabase, userId]);

  useEffect(() => {
    load();
    const channel = supabase
      .channel(`notifications:${userId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `recipient_id=eq.${userId}` }, () => load())
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "notifications", filter: `recipient_id=eq.${userId}` }, () => load())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [load, supabase, userId]);

  function restoreNotification(item: Notification) {
    setItems((prev) => {
      if (prev.some((n) => n.id === item.id)) return prev;
      return [...prev, item].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );
    });
    setUnreadCount((c) => c + 1);
  }

  async function markAll() {
    const backup = items;
    const backupCount = unreadCount;
    setActionError("");
    setItems([]);
    setUnreadCount(0);
    const { error } = await supabase.rpc("mark_all_notifications_read");
    if (error) {
      setItems(backup);
      setUnreadCount(backupCount);
      setActionError("Couldn't mark all notifications as read.");
      return;
    }
    load();
  }

  async function markRead(id: string) {
    const target = items.find((n) => n.id === id);
    if (!target) return;
    setActionError("");
    setItems((prev) => prev.filter((n) => n.id !== id));
    setUnreadCount((c) => Math.max(0, c - 1));
    const { error } = await supabase.rpc("mark_notification_read", { p_id: id });
    if (error) {
      restoreNotification(target);
      setActionError("Couldn't mark that notification as read.");
      return;
    }
    load();
  }

  return (
    <div style={{ position: "relative" }}>
      <button onClick={() => setOpen((v) => !v)}>🔔 {unreadCount > 0 ? unreadCount : ""}</button>
      {open && (
        <div style={{ position: "absolute", right: 0, top: 30, width: "min(300px, calc(100vw - 32px))", maxHeight: "min(60dvh, 420px)", overflowY: "auto", background: "#111", color: "#fff", padding: 10, borderRadius: 8, zIndex: 50 }}>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <strong>Notifications</strong>
            <button onClick={markAll}>Mark all read</button>
          </div>
          {actionError && <p style={{ color: "#ffb3c1", fontSize: 11 }}>{actionError}</p>}
          {items.length === 0 && <p>No notifications</p>}
          {items.map((n) => (
            <div key={n.id} style={{ marginTop: 8 }}>
              <div>{n.type}</div>
              <small>{new Date(n.created_at).toLocaleString()}</small>
              <button onClick={() => markRead(n.id)}>Mark read</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
