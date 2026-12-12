"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";

// ─── Types ────────────────────────────────────────────────────────────────────

type PresenceStatus = "online" | "offline" | "connecting";

interface PresenceContextValue {
  /** Subscribe to a remote user's online status. Returns an unsubscribe fn. */
  subscribeToUser: (userId: string, cb: (status: PresenceStatus) => void) => () => void;
}

// ─── Context ──────────────────────────────────────────────────────────────────

const PresenceContext = createContext<PresenceContextValue>({
  subscribeToUser: () => () => undefined,
});

export function usePresence(userId: string | null): PresenceStatus {
  const ctx = useContext(PresenceContext);
  const [status, setStatus] = useState<PresenceStatus>("connecting");

  useEffect(() => {
    if (!userId) return;
    return ctx.subscribeToUser(userId, setStatus);
  }, [userId, ctx]);

  return status;
}

// ─── Provider ─────────────────────────────────────────────────────────────────

export function PresenceProvider({
  currentUserId,
  children,
}: {
  currentUserId: string;
  children: React.ReactNode;
}) {
  const supabase = useMemo(() => createClient(), []);

  // Map of userId → Set of subscriber callbacks
  const subscribersRef = useRef<Map<string, Set<(s: PresenceStatus) => void>>>(new Map());
  // Map of userId → active RealtimeChannel
  const channelsRef = useRef<Map<string, RealtimeChannel>>(new Map());
  // Own presence channel ref
  const ownChannelRef = useRef<RealtimeChannel | null>(null);

  // ── Publish own presence ────────────────────────────────────────────────────

  useEffect(() => {
    const topic = `hoshino:user:${currentUserId}`;
    // Unique key per browser tab/session
    const sessionKey = `${currentUserId}-${Math.random().toString(36).slice(2)}`;

    const channel = supabase.channel(topic, {
      config: { presence: { key: sessionKey } },
    });

    channel.subscribe(async (status) => {
      if (status === "SUBSCRIBED") {
        await channel.track({ online_at: new Date().toISOString() });
      }
    });

    ownChannelRef.current = channel;

    return () => {
      void supabase.removeChannel(channel);
      ownChannelRef.current = null;
    };
  }, [currentUserId, supabase]);

  // ── Subscribe to a remote user ──────────────────────────────────────────────

  const subscribeToUser = useCallback(
    (userId: string, cb: (s: PresenceStatus) => void): (() => void) => {
      // Register subscriber
      if (!subscribersRef.current.has(userId)) {
        subscribersRef.current.set(userId, new Set());
      }
      subscribersRef.current.get(userId)!.add(cb);

      // Notify with current status if channel already exists
      const existing = channelsRef.current.get(userId);
      if (existing) {
        const state = existing.presenceState<{ online_at: string }>();
        const isOnline = Object.keys(state).length > 0;
        cb(isOnline ? "online" : "offline");
      } else {
        cb("connecting");
      }

      // Create channel if not already watching this user
      if (!channelsRef.current.has(userId)) {
        const topic = `hoshino:user:${userId}`;
        const channel = supabase.channel(topic);

        const notify = (status: PresenceStatus) => {
          subscribersRef.current.get(userId)?.forEach((fn) => fn(status));
        };

        channel
          .on("presence", { event: "sync" }, () => {
            const state = channel.presenceState<{ online_at: string }>();
            notify(Object.keys(state).length > 0 ? "online" : "offline");
          })
          .on("presence", { event: "join" }, () => notify("online"))
          .on("presence", { event: "leave" }, () => {
            const state = channel.presenceState<{ online_at: string }>();
            notify(Object.keys(state).length > 0 ? "online" : "offline");
          })
          .subscribe((status) => {
            if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
              notify("connecting");
            }
          });

        channelsRef.current.set(userId, channel);
      }

      // Return unsubscribe
      return () => {
        const subs = subscribersRef.current.get(userId);
        if (subs) {
          subs.delete(cb);
          // If no more subscribers, tear down the channel
          if (subs.size === 0) {
            subscribersRef.current.delete(userId);
            const ch = channelsRef.current.get(userId);
            if (ch) {
              void supabase.removeChannel(ch);
              channelsRef.current.delete(userId);
            }
          }
        }
      };
    },
    [supabase]
  );

  // ── Cleanup all channels on unmount ────────────────────────────────────────

  useEffect(() => {
    const channels = channelsRef.current;
    const subscribers = subscribersRef.current;
    return () => {
      channels.forEach((ch) => { void supabase.removeChannel(ch); });
      channels.clear();
      subscribers.clear();
    };
  }, [supabase]);

  const value = useMemo(() => ({ subscribeToUser }), [subscribeToUser]);

  return (
    <PresenceContext.Provider value={value}>
      {children}
    </PresenceContext.Provider>
  );
}
