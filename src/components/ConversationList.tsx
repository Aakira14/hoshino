"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { usePresence } from "@/components/PresenceContext";

// ─── Types ────────────────────────────────────────────────────────────────────

type ProfileRow = {
  id: string;
  username: string;
  avatar_path: string | null;
  mood: string | null;
};

// Represents a deleted account tombstone
const DELETED_PROFILE: ProfileRow = {
  id: "",
  username: "Deleted account",
  avatar_path: "/avatars/penguin.jpg",
  mood: null,
};

type ConversationItem = {
  conversationId: string;
  participant: ProfileRow;
  lastMessage: string | null;
  lastMessageAt: string | null;
  unreadCount: number;
};

type Props = {
  currentUserId: string;
  contacts: ProfileRow[];
  selectedConversationId: string | null;
  onSelectContact: (contact: ProfileRow | null) => void;
};

// ─── ConvRow sub-component (needs its own hook call for presence) ────────────

function ConvRow({
  item,
  isActive,
  onSelect,
  formatRelativeTime,
}: {
  item: ConversationItem;
  isActive: boolean;
  onSelect: () => void;
  formatRelativeTime: (iso: string) => string;
}) {
  const presence = usePresence(item.participant.id || null);
  return (
    <button
      className={`conv-row ${isActive ? "conv-row-active" : ""}`}
      onClick={onSelect}
    >
      <span className="conv-avatar">
        <Image
          src={item.participant.avatar_path || "/avatars/penguin.jpg"}
          alt=""
          fill
          sizes="36px"
          unoptimized
        />
        {item.participant.id && (
          <span className={`conv-presence-dot presence-dot presence-dot-${presence}`} />
        )}
      </span>
      <span className="conv-info">
        <span className="conv-name">@{item.participant.username}</span>
        <span className="conv-preview">
          {item.lastMessage
            ? item.lastMessage.length > 28
              ? item.lastMessage.slice(0, 28) + "…"
              : item.lastMessage
            : "No messages yet"}
        </span>
      </span>
      <span className="conv-meta">
        {item.lastMessageAt && (
          <span className="conv-time">{formatRelativeTime(item.lastMessageAt)}</span>
        )}
        {item.unreadCount > 0 && (
          <span className="conv-unread">{item.unreadCount}</span>
        )}
      </span>
    </button>
  );
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function ConversationList({
  currentUserId,
  contacts,
  selectedConversationId,
  onSelectContact,
}: Props) {
  const supabase = useMemo(() => createClient(), []);
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [loading, setLoading] = useState(true);

  const loadConversations = useCallback(async () => {
    setLoading(true);

    const { data: memberRows, error: memberError } = await supabase
      .from("conversation_members")
      .select("conversation_id")
      .eq("user_id", currentUserId);

    if (memberError || !memberRows || memberRows.length === 0) {
      setLoading(false);
      return;
    }

    const convIds = memberRows.map((r: { conversation_id: string }) => r.conversation_id);

    // Fetch all members of those conversations (user_id may be null for deleted accounts).
    // We cannot use .neq() alone because Postgres NULL != x evaluates to NULL (not true),
    // which would silently drop tombstone rows. Use an explicit OR filter instead.
    const { data: allMembers, error: allMembersError } = await supabase
      .from("conversation_members")
      .select("conversation_id, user_id")
      .in("conversation_id", convIds)
      .or(`user_id.neq.${currentUserId},user_id.is.null`);

    if (allMembersError || !allMembers) {
      setLoading(false);
      return;
    }

    // Collect non-null other user IDs to fetch profiles
    const otherUserIds = [
      ...new Set(
        (allMembers as { conversation_id: string; user_id: string | null }[])
          .map((m) => m.user_id)
          .filter((id): id is string => id !== null)
      ),
    ];

    const profileMap = new Map<string, ProfileRow>();
    if (otherUserIds.length > 0) {
      const { data: profiles } = await supabase
        .from("profiles")
        .select("id, username, avatar_path, mood")
        .in("id", otherUserIds);
      if (profiles) {
        for (const p of profiles as ProfileRow[]) profileMap.set(p.id, p);
      }
    }

    const { data: latestMsgs, error: msgsError } = await supabase
      .from("messages")
      .select("conversation_id, body, sticker_path, message_type, created_at, sender_id, seen_at")
      .in("conversation_id", convIds)
      .order("created_at", { ascending: false });

    type MsgRow = {
      conversation_id: string;
      body: string | null;
      sticker_path: string | null;
      message_type: string;
      created_at: string;
      sender_id: string | null;
      seen_at: string | null;
    };

    const latestByConv = new Map<string, MsgRow>();
    const unreadByConv = new Map<string, number>();

    if (!msgsError && latestMsgs) {
      for (const msg of latestMsgs as MsgRow[]) {
        if (!latestByConv.has(msg.conversation_id)) {
          latestByConv.set(msg.conversation_id, msg);
        }
        // sender_id null means deleted account — treat as incoming
        if (msg.sender_id !== currentUserId && !msg.seen_at) {
          unreadByConv.set(
            msg.conversation_id,
            (unreadByConv.get(msg.conversation_id) ?? 0) + 1
          );
        }
      }
    }

    const items: ConversationItem[] = [];
    for (const member of allMembers as { conversation_id: string; user_id: string | null }[]) {
      // Resolve profile: null user_id → deleted account placeholder
      const profile = member.user_id
        ? (profileMap.get(member.user_id) ?? DELETED_PROFILE)
        : DELETED_PROFILE;

      const latest = latestByConv.get(member.conversation_id);
      const lastMessage = latest
        ? latest.message_type === "sticker" ? "✿ Sticker" : (latest.body ?? null)
        : null;

      items.push({
        conversationId: member.conversation_id,
        participant: profile,
        lastMessage,
        lastMessageAt: latest?.created_at ?? null,
        unreadCount: unreadByConv.get(member.conversation_id) ?? 0,
      });
    }

    items.sort((a, b) => {
      if (!a.lastMessageAt && !b.lastMessageAt) return 0;
      if (!a.lastMessageAt) return 1;
      if (!b.lastMessageAt) return -1;
      return b.lastMessageAt.localeCompare(a.lastMessageAt);
    });

    setConversations(items);
    setLoading(false);
  }, [currentUserId, supabase]);

  useEffect(() => {
    async function fetch() { await loadConversations(); }
    void fetch();
  }, [loadConversations]);

  // Refresh list when a new conversation_member row is inserted (incoming conversation)
  useEffect(() => {
    const channel = supabase
      .channel("conv-list-updates")
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "conversation_members",
          filter: `user_id=eq.${currentUserId}`,
        },
        () => { void loadConversations(); }
      )
      .subscribe();

    return () => { void supabase.removeChannel(channel); };
  }, [currentUserId, supabase, loadConversations]);

  // Contacts that don't yet have a conversation
  const contactsWithoutConv = contacts.filter(
    (c) => !conversations.some((conv) => conv.participant.id === c.id)
  );

  function formatRelativeTime(iso: string) {
    const now = new Date();
    const diff = now.getTime() - new Date(iso).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "now";
    if (mins < 60) return `${mins}m`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h`;
    return `${Math.floor(hrs / 24)}d`;
  }

  if (loading) {
    return <div className="empty-sidebar">Loading conversations...</div>;
  }

  return (
    <div className="conv-list">
      {conversations.length === 0 && contactsWithoutConv.length === 0 && (
        <div className="empty-sidebar">
          No conversations yet.<br />Add friends in Explore to start chatting ✦
        </div>
      )}

      {conversations.map((item) => (
        <ConvRow
          key={item.conversationId}
          item={item}
          isActive={item.conversationId === selectedConversationId}
          onSelect={() => onSelectContact(item.participant)}
          formatRelativeTime={formatRelativeTime}
        />
      ))}

      {contactsWithoutConv.length > 0 && (
        <>
          {conversations.length > 0 && (
            <div className="conv-section-label">NEW CONVERSATION</div>
          )}
          {contactsWithoutConv.map((contact) => (
            <button
              key={contact.id}
              className="conv-row conv-row-new"
              onClick={() => onSelectContact(contact)}
            >
              <span className="conv-avatar">
                <Image
                  src={contact.avatar_path || "/avatars/penguin.jpg"}
                  alt=""
                  fill
                  sizes="36px"
                  unoptimized
                />
              </span>
              <span className="conv-info">
                <span className="conv-name">@{contact.username}</span>
                <span className="conv-preview">Start a conversation ✦</span>
              </span>
            </button>
          ))}
        </>
      )}
    </div>
  );
}
