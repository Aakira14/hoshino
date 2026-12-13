"use client";

import Image from "next/image";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import AssetPicker from "@/components/AssetPicker";
import { usePresence } from "@/components/PresenceContext";
import type { AvatarAsset, StickerAsset } from "@/lib/sticker-catalog";
import DisappearingSettings from "@/components/DisappearingSettings";
import type { DisappearingConfig } from "@/components/DisappearingSettings";
import EmojiPicker from "@/components/EmojiPicker";

// ─── Types ────────────────────────────────────────────────────────────────────

type ProfileRow = {
  id: string;
  username: string;
  avatar_path: string | null;
  mood: string | null;
};

type Message = {
  id: string;
  conversation_id: string;
  sender_id: string | null;
  // "system" is inserted by DB trigger only — never by clients
  message_type: "text" | "sticker" | "deleted" | "system";
  body: string | null;
  sticker_path: string | null;
  created_at: string;
  delivered_at: string | null;
  seen_at: string | null;
  expires_at: string | null;
  deleted_at: string | null;
};

type Props = {
  currentUserId: string;
  recipient: ProfileRow | null; // null when the other participant is deleted
  onBack?: () => void;
};

const PAGE_SIZE = 50;
const NEAR_BOTTOM_PX = 120;
const NEAR_TOP_PX = 80;

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatDateLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "TODAY";
  if (d.toDateString() === yesterday.toDateString()) return "YESTERDAY";
  return d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }).toUpperCase();
}

function isSameDay(a: string, b: string) {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

// ─── Status tick ──────────────────────────────────────────────────────────────

function StatusTick({ msg, isOptimistic }: { msg: Message; isOptimistic: boolean }) {
  if (isOptimistic) return <span className="msg-status msg-status-sending" title="Sending">◷</span>;
  if (msg.seen_at)      return <span className="msg-status msg-status-seen" title="Seen">✓✓</span>;
  if (msg.delivered_at) return <span className="msg-status msg-status-delivered" title="Delivered">✓✓</span>;
  return <span className="msg-status msg-status-sent" title="Sent">✓</span>;
}

// ─── Presence dot ─────────────────────────────────────────────────────────────

function PresenceDot({ userId }: { userId: string }) {
  const status = usePresence(userId);
  return (
    <span
      className={`presence-dot presence-dot-${status}`}
      title={status === "connecting" ? "Connecting…" : status === "online" ? "Online" : "Offline"}
    />
  );
}

// ─── Expiry countdown ─────────────────────────────────────────────────────────

function ExpiryBadge({ expiresAt }: { expiresAt: string }) {
  const [label, setLabel] = useState("");
  useEffect(() => {
    function update() {
      const diff = new Date(expiresAt).getTime() - Date.now();
      if (diff <= 0) { setLabel("expired"); return; }
      const s = Math.floor(diff / 1000);
      if (s < 60)   { setLabel(`${s}s`); return; }
      const m = Math.floor(s / 60);
      if (m < 60)   { setLabel(`${m}m`); return; }
      const h = Math.floor(m / 60);
      if (h < 24)   { setLabel(`${h}h`); return; }
      setLabel(`${Math.floor(h / 24)}d`);
    }
    update();
    const t = setInterval(update, 10000);
    return () => clearInterval(t);
  }, [expiresAt]);
  return <span className="msg-expiry-badge" title={`Disappears in ${label}`}>⏱{label}</span>;
}

// ─── Message action menu ──────────────────────────────────────────────────────

function MsgActions({
  msg, isOwn, onDeleteForMe, onDeleteForEveryone,
}: {
  msg: Message;
  isOwn: boolean;
  onDeleteForMe: (id: string) => void;
  onDeleteForEveryone: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties | null>(null);
  const dotBtnRef = useRef<HTMLButtonElement>(null);

  // Close on viewport resize so a clamped mobile menu never goes stale
  useEffect(() => {
    if (!open) return;
    function onResize() { setOpen(false); }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [open]);

  // Hide for deleted/system messages and optimistic entries
  if (msg.message_type === "deleted" || msg.message_type === "system" || msg.id.startsWith("opt-")) return null;

  function toggleMenu() {
    if (open) {
      setOpen(false);
      return;
    }
    // On mobile the absolutely-positioned menu can overflow the chat body
    // (clipped by overflow-x:hidden) for short bubbles. Pin it to the
    // viewport instead, clamped on-screen and flipped above the button
    // when there is no room below. Desktop keeps the CSS placement.
    const btn = dotBtnRef.current;
    if (btn && window.innerWidth <= 650) {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const rect = btn.getBoundingClientRect();
      const menuW = 190;
      const menuH = isOwn ? 84 : 48;
      const left = Math.min(Math.max(rect.left, 8), Math.max(8, vw - menuW - 8));
      let top = rect.bottom + 4;
      if (top + menuH > vh - 8) top = Math.max(8, rect.top - menuH - 4);
      setMenuStyle({ position: "fixed", left, top, right: "auto" });
    } else {
      setMenuStyle(null);
    }
    setOpen(true);
  }

  return (
    <div className="msg-actions" onMouseLeave={() => setOpen(false)}>
      <button
        ref={dotBtnRef}
        className="msg-action-dot-btn"
        title="Message actions"
        onClick={toggleMenu}
        aria-haspopup="true"
        aria-expanded={open}
      >⋯</button>
      {open && (
        <div className="msg-action-menu" role="menu" style={menuStyle ?? undefined}>
          <button role="menuitem" onClick={() => { setOpen(false); onDeleteForMe(msg.id); }}>Delete for me</button>
          {isOwn && (
            <button role="menuitem" className="msg-action-danger" onClick={() => { setOpen(false); onDeleteForEveryone(msg.id); }}>Delete for everyone</button>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Deleted account placeholder ─────────────────────────────────────────────

const DELETED_PROFILE: ProfileRow = {
  id: "",
  username: "Deleted account",
  avatar_path: "/avatars/penguin.jpg",
  mood: null,
};

// ─── Component ────────────────────────────────────────────────────────────────

export default function ChatWindow({ currentUserId, recipient, onBack }: Props) {
  const resolvedRecipient = recipient ?? DELETED_PROFILE;
  const isArchived = recipient === null;
  const supabase = useMemo(() => createClient(), []);

  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loadingConv, setLoadingConv] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasOlder, setHasOlder] = useState(false);
  const [convError, setConvError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [body, setBody] = useState("");
  const [showStickers, setShowStickers] = useState(false);
  const [showEmoji, setShowEmoji] = useState(false);
  const [showDisappearing, setShowDisappearing] = useState(false);
  const [disappearingCfg, setDisappearingCfg] = useState<DisappearingConfig>({ mode: "off", duration_seconds: 86400 });
  const [hiddenMsgIds, setHiddenMsgIds] = useState<Set<string>>(new Set());
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [realtimeStatus, setRealtimeStatus] = useState<"connecting" | "connected" | "error">("connecting");
  const [newMessagesBelow, setNewMessagesBelow] = useState(0);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [clearedBefore, setClearedBefore] = useState<Record<string, string>>({});

  const scrollRef = useRef<HTMLDivElement>(null);
  const chatHeaderMenuRef = useRef<HTMLDivElement>(null);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const nearBottomRef = useRef(true);
  const belowCountRef = useRef(0);
  const initialScrollPendingRef = useRef(true);
  const scrollConvRef = useRef<string | null>(null);
  const prevIdsRef = useRef<Set<string>>(new Set());
  const prependAnchorRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
  const loadingOlderRef = useRef(false);

  const setBelowCount = useCallback((n: number) => {
    belowCountRef.current = n;
    setNewMessagesBelow(n);
  }, []);

  function jumpToLatest() {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    nearBottomRef.current = true;
    setBelowCount(0);
  }

  // Header options dropdown: close on outside interaction or Escape.
  // (No hover-based closing: the menu stays open while the cursor moves
  // between the trigger and the options; click/tap toggle still works.)
  useEffect(() => {
    if (!showHeaderMenu) return;
    function onPointerDown(e: PointerEvent) {
      if (chatHeaderMenuRef.current && !chatHeaderMenuRef.current.contains(e.target as Node)) {
        setShowHeaderMenu(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setShowHeaderMenu(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [showHeaderMenu]);

  const isVisibleRef = useRef(
    typeof document !== "undefined" && document.visibilityState === "visible"
  );
  const seenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Open / create conversation ──────────────────────────────────────────────

  useEffect(() => {
    let cancelled = false;

    async function openConversation() {
      setLoadingConv(true);
      setConvError(null);
      setMessages([]);
      setConversationId(null);
      setShowDisappearing(false);

      if (isArchived) {
        const { data: memberRows, error: memberError } = await supabase
          .from("conversation_members")
          .select("conversation_id")
          .eq("user_id", currentUserId);

        if (cancelled) return;
        if (memberError || !memberRows || memberRows.length === 0) {
          setConvError("Could not load archived conversation.");
          setLoadingConv(false);
          return;
        }
        const convIds = memberRows.map((r: { conversation_id: string }) => r.conversation_id);
        const { data: tombstones, error: tombError } = await supabase
          .from("conversation_members")
          .select("conversation_id")
          .in("conversation_id", convIds)
          .is("user_id", null)
          .limit(1);

        if (cancelled) return;
        if (tombError || !tombstones || tombstones.length === 0) {
          setConvError("Could not find archived conversation.");
          setLoadingConv(false);
          return;
        }
        setConversationId((tombstones[0] as { conversation_id: string }).conversation_id);
        setLoadingConv(false);
        return;
      }

      const { data, error } = await supabase.rpc("create_direct_conversation", {
        p_other_user_id: recipient!.id,
      });
      if (cancelled) return;
      if (error) {
        setConvError(error.message);
        setLoadingConv(false);
        return;
      }
      setConversationId(data as string);
      setLoadingConv(false);
    }

    void openConversation();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isArchived, recipient?.id, currentUserId, supabase]);

  // ── Load initial messages ───────────────────────────────────────────────────

  const loadMessages = useCallback(async (convId: string) => {
    setLoadingMsgs(true);
    const { data, error } = await supabase
      .from("messages")
      .select("id, conversation_id, sender_id, message_type, body, sticker_path, created_at, delivered_at, seen_at, expires_at, deleted_at")
      .eq("conversation_id", convId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(PAGE_SIZE);

    if (error) {
      setConvError("Couldn't load messages.");
      setLoadingMsgs(false);
      return;
    }
    const rows = ((data ?? []) as Message[]).reverse();
    setMessages(rows);
    setHasOlder(rows.length === PAGE_SIZE);
    setLoadingMsgs(false);
  }, [supabase]);

  // ── Load disappearing settings ──────────────────────────────────────────────

  useEffect(() => {
    if (!conversationId) return;
    supabase
      .from("conversation_disappearing_settings")
      .select("mode, duration_seconds")
      .eq("conversation_id", conversationId)
      .maybeSingle()
      .then(({ data }) => {
        if (data) setDisappearingCfg({ mode: data.mode as DisappearingConfig["mode"], duration_seconds: data.duration_seconds });
      });
  }, [conversationId, supabase]);

  // ── Load per-user hidden message ids ───────────────────────────────────────

  useEffect(() => {
    if (!conversationId) return;
    supabase
      .from("message_user_deletions")
      .select("message_id")
      .eq("user_id", currentUserId)
      .then(({ data }) => {
        if (data) setHiddenMsgIds(new Set((data as { message_id: string }[]).map((r) => r.message_id)));
      });
  }, [conversationId, currentUserId, supabase]);

  useEffect(() => {
    if (!conversationId) return;
    async function fetch() { await loadMessages(conversationId!); }
    void fetch();
  }, [conversationId, loadMessages]);

  // ── Bulk-deliver unacknowledged messages when conversation loads ────────────

  const tryDeliver = useCallback(async (convId: string) => {
    const { error } = await supabase.rpc("mark_conversation_delivered", {
      p_conversation_id: convId,
    });
    if (!error) {
      const now = new Date().toISOString();
      setMessages((prev) =>
        prev.map((m) =>
          m.sender_id !== currentUserId && !m.delivered_at
            ? { ...m, delivered_at: now }
            : m
        )
      );
    }
  }, [currentUserId, supabase]);

  useEffect(() => {
    if (!conversationId || loadingMsgs) return;
    const hasUndelivered = messages.some(
      (m) => m.sender_id !== currentUserId && m.delivered_at === null
    );
    if (!hasUndelivered) return;
    void tryDeliver(conversationId);
  }, [conversationId, loadingMsgs, messages, currentUserId, tryDeliver]);

  // ── Load older messages (pagination) ───────────────────────────────────────

  async function loadOlderMessages() {
    if (!conversationId || messages.length === 0 || loadingOlder || loadingOlderRef.current || !hasOlder) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    const oldest = messages[0];
    const { data, error } = await supabase
      .from("messages")
      .select("id, conversation_id, sender_id, message_type, body, sticker_path, created_at, delivered_at, seen_at, expires_at, deleted_at")
      .eq("conversation_id", conversationId)
      .or(`created_at.lt.${oldest.created_at},and(created_at.eq.${oldest.created_at},id.lt.${oldest.id})`)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(PAGE_SIZE);

    if (!error && data && data.length > 0) {
      const older = (data as Message[]).reverse();
      const el = scrollRef.current;
      if (el) {
        prependAnchorRef.current = { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop };
      }
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const fresh = older.filter((m) => !seen.has(m.id));
        return [...fresh, ...prev];
      });
      setHasOlder(data.length === PAGE_SIZE);
    } else if (!error) {
      setHasOlder(false);
    }
    loadingOlderRef.current = false;
    setLoadingOlder(false);
  }

  function handleBodyScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    nearBottomRef.current = distanceFromBottom <= NEAR_BOTTOM_PX;
    if (nearBottomRef.current && belowCountRef.current > 0) setBelowCount(0);
    if (
      el.scrollTop <= NEAR_TOP_PX &&
      el.scrollHeight > el.clientHeight + NEAR_TOP_PX
    ) {
      void loadOlderMessages();
    }
  }

  // ── Delete for me ───────────────────────────────────────────────────────────

  async function handleDeleteForMe(msgId: string) {
    const { error } = await supabase.rpc("delete_message_for_me", { p_message_id: msgId });
    if (!error) setHiddenMsgIds((prev) => new Set([...prev, msgId]));
  }

  // ── Bulk selection: delete selected for me ──────────────────────────────────

  function isSelectable(msg: Message) {
    return msg.message_type !== "deleted" && msg.message_type !== "system" && !msg.id.startsWith("opt-");
  }

  function toggleSelected(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function exitSelecting() {
    setSelecting(false);
    setSelectedIds(new Set());
    setConfirmDeleteSelected(false);
  }

  async function deleteSelectedForMe() {
    if (selectedIds.size === 0 || bulkBusy) return;
    setBulkBusy(true);
    setSendError(null);
    const ids = [...selectedIds];
    const results = await Promise.allSettled(
      ids.map((id) => supabase.rpc("delete_message_for_me", { p_message_id: id }))
    );
    const succeeded: string[] = [];
    const failed: string[] = [];
    results.forEach((result, i) => {
      if (result.status === "fulfilled" && !result.value.error) succeeded.push(ids[i]);
      else failed.push(ids[i]);
    });
    setBulkBusy(false);
    if (succeeded.length > 0) {
      setHiddenMsgIds((prev) => new Set([...prev, ...succeeded]));
    }
    if (failed.length > 0) {
      setSelectedIds(new Set(failed));
      setConfirmDeleteSelected(false);
      setSendError(`Couldn't delete ${failed.length} message${failed.length === 1 ? "" : "s"} for you.`);
    } else {
      exitSelecting();
    }
  }

  // ── Clear chat for me ───────────────────────────────────────────────────────

  async function handleClearChatForMe() {
    if (!conversationId || bulkBusy) return;
    setBulkBusy(true);
    setSendError(null);
    setConfirmClear(false);

    // Cutoff from the database itself (no client-clock skew): everything in
    // this conversation up to the latest message is hidden for this user.
    // Messages arriving afterwards have later timestamps and show normally.
    const { data: latest } = await supabase
      .from("messages")
      .select("created_at")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();
    const cutoff = (latest?.created_at as string | undefined) ?? new Date().toISOString();

    const { error } = await supabase.rpc("clear_conversation_for_me", {
      p_conversation_id: conversationId,
    });
    setBulkBusy(false);
    if (error) {
      setSendError("Couldn't clear this chat for you. Please try again.");
      return;
    }
    setClearedBefore((prev) => ({ ...prev, [conversationId]: cutoff }));
    const { data } = await supabase
      .from("message_user_deletions")
      .select("message_id")
      .eq("user_id", currentUserId);
    if (data) {
      setHiddenMsgIds(new Set((data as { message_id: string }[]).map((r) => r.message_id)));
    }
    exitSelecting();
  }

  // ── Delete for everyone ─────────────────────────────────────────────────────

  async function handleDeleteForEveryone(msgId: string) {
    const { error } = await supabase.rpc("delete_message_for_everyone", { p_message_id: msgId });
    if (!error) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId
            ? { ...m, message_type: "deleted" as const, body: null, sticker_path: null, deleted_at: new Date().toISOString() }
            : m
        )
      );
    } else {
      setSendError(error.message);
    }
    setConfirmDeleteId(null);
  }

  // ── Realtime subscription ───────────────────────────────────────────────────

  useEffect(() => {
    if (!conversationId) return;

    if (channelRef.current) {
      void supabase.removeChannel(channelRef.current);
      channelRef.current = null;
    }

    const channel = supabase
      .channel(`chat:${conversationId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const newMsg = payload.new as Message;
          setMessages((prev) => {
            // Dedup: replace optimistic entry if body/type match, else append
            const optIdx = prev.findIndex(
              (m) =>
                m.id.startsWith("opt-") &&
                m.message_type === newMsg.message_type &&
                m.sender_id === newMsg.sender_id &&
                (newMsg.message_type === "text"
                  ? m.body === newMsg.body
                  : m.sticker_path === newMsg.sticker_path)
            );
            if (optIdx !== -1) {
              const next = [...prev];
              next[optIdx] = newMsg;
              return next;
            }
            if (prev.some((m) => m.id === newMsg.id)) return prev;
            const next = [...prev];
            const newTime = Date.parse(newMsg.created_at);
            let insertAt = next.length;
            while (insertAt > 0) {
              const candidate = next[insertAt - 1];
              const candidateTime = Date.parse(candidate.created_at);
              if (candidateTime > newTime || (candidateTime === newTime && candidate.id > newMsg.id)) {
                insertAt -= 1;
              } else {
                break;
              }
            }
            next.splice(insertAt, 0, newMsg);
            return next;
          });
          // Acknowledge delivery for incoming messages via bulk RPC
          if (newMsg.sender_id !== currentUserId && newMsg.message_type !== "system") {
            void tryDeliver(newMsg.conversation_id);
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const updated = payload.new as Message;
          setMessages((prev) =>
            prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m))
          );
        }
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const deleted = payload.old as { id: string };
          // Physical deletion by expiry cleanup — remove from local state
          setMessages((prev) => prev.filter((m) => m.id !== deleted.id));
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "conversation_disappearing_settings",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const row = payload.new as { mode: string; duration_seconds: number } | null;
          if (row) setDisappearingCfg({ mode: row.mode as DisappearingConfig["mode"], duration_seconds: row.duration_seconds });
        }
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setRealtimeStatus("connected");
          void tryDeliver(conversationId);
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setRealtimeStatus("error");
        } else {
          setRealtimeStatus("connecting");
        }
      });

    channelRef.current = channel;

    return () => {
      void supabase.removeChannel(channel);
      channelRef.current = null;
    };
  }, [conversationId, currentUserId, tryDeliver, supabase]);

  // ── Scroll anchoring: initial bottom, follow tail only when near bottom ───

  useLayoutEffect(() => {
    if (scrollConvRef.current !== conversationId) {
      scrollConvRef.current = conversationId;
      prevIdsRef.current = new Set();
      initialScrollPendingRef.current = true;
      nearBottomRef.current = true;
      prependAnchorRef.current = null;
      setSelecting(false);
      setSelectedIds(new Set());
      setConfirmDeleteSelected(false);
      setConfirmClear(false);
      setShowHeaderMenu(false);
      if (belowCountRef.current > 0) setBelowCount(0);
    }

    const el = scrollRef.current;
    if (!el) return;

    const currentIds = new Set(messages.map((m) => m.id));

    if (prependAnchorRef.current) {
      const anchor = prependAnchorRef.current;
      prependAnchorRef.current = null;
      el.scrollTop = anchor.scrollTop + (el.scrollHeight - anchor.scrollHeight);
      prevIdsRef.current = currentIds;
      return;
    }

    if (loadingMsgs || !conversationId) {
      prevIdsRef.current = currentIds;
      return;
    }

    if (initialScrollPendingRef.current) {
      initialScrollPendingRef.current = false;
      el.scrollTop = el.scrollHeight;
      nearBottomRef.current = true;
      if (belowCountRef.current > 0) setBelowCount(0);
      prevIdsRef.current = currentIds;
      return;
    }

    const prevIds = prevIdsRef.current;
    prevIdsRef.current = currentIds;

    const tail = messages[messages.length - 1];
    if (!tail || prevIds.has(tail.id)) return;

    if (tail.sender_id === currentUserId || nearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      nearBottomRef.current = true;
      if (belowCountRef.current > 0) setBelowCount(0);
      return;
    }

    let count = 0;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (prevIds.has(messages[i].id)) break;
      if (messages[i].sender_id !== currentUserId) count += 1;
    }
    if (count > 0) setBelowCount(belowCountRef.current + count);
  }, [messages, loadingMsgs, conversationId, currentUserId, setBelowCount]);

  // Keep the tail pinned on viewport changes (mobile keyboard, URL bar) only
  // when the user was already near the bottom.
  useEffect(() => {
    function onResize() {
      if (!nearBottomRef.current) return;
      const el = scrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }
    window.addEventListener("resize", onResize);
    window.visualViewport?.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.visualViewport?.removeEventListener("resize", onResize);
    };
  }, []);

  // ── Mark seen ──────────────────────────────────────────────────────────────

  const trySeen = useCallback(() => {
    if (!conversationId || !isVisibleRef.current) return;
    const hasUnread = messages.some(
      (m) => m.sender_id !== currentUserId && !m.seen_at
    );
    if (!hasUnread) return;

    if (seenTimerRef.current) clearTimeout(seenTimerRef.current);
    seenTimerRef.current = setTimeout(async () => {
      const { error } = await supabase.rpc("mark_conversation_seen", {
        p_conversation_id: conversationId,
      });
      if (!error) {
        const now = new Date().toISOString();
        setMessages((prev) =>
          prev.map((m) =>
            m.sender_id !== currentUserId && !m.seen_at
              ? { ...m, seen_at: now }
              : m
          )
        );
      }
    }, 300);
  }, [conversationId, messages, currentUserId, supabase]);

  useEffect(() => {
    if (!loadingMsgs) trySeen();
  }, [messages, loadingMsgs, trySeen]);

  useEffect(() => {
    function onVisible() {
      isVisibleRef.current = document.visibilityState === "visible";
      if (isVisibleRef.current) trySeen();
    }
    function onFocus() { isVisibleRef.current = true; trySeen(); }
    function onBlur()  { isVisibleRef.current = false; }

    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
      if (seenTimerRef.current) clearTimeout(seenTimerRef.current);
    };
  }, [trySeen]);

  // ── Send text ───────────────────────────────────────────────────────────────

  async function sendText() {
    const trimmed = body.trim();
    if (!trimmed || !conversationId || sending) return;
    if (trimmed.length > 4000) {
      setSendError("Message is too long (max 4000 characters).");
      return;
    }
    setSending(true);
    setSendError(null);

    const optimisticId = `opt-${Date.now()}`;
    const optimistic: Message = {
      id: optimisticId,
      conversation_id: conversationId,
      sender_id: currentUserId,
      message_type: "text",
      body: trimmed,
      sticker_path: null,
      created_at: new Date().toISOString(),
      delivered_at: null,
      seen_at: null,
      expires_at: null,
      deleted_at: null,
    };
    setMessages((prev) => [...prev, optimistic]);
    setBody("");

    const { data, error } = await supabase
      .from("messages")
      .insert({
        conversation_id: conversationId,
        sender_id: currentUserId,
        message_type: "text",
        body: trimmed,
      })
      .select("id, conversation_id, sender_id, message_type, body, sticker_path, created_at, delivered_at, seen_at, expires_at, deleted_at")
      .single();

    if (error) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      setBody(trimmed);
      setSendError(error.message || "Failed to send message.");
    } else {
      setMessages((prev) =>
        prev.map((m) => (m.id === optimisticId ? (data as Message) : m))
      );
    }
    setSending(false);
  }

  // ── Send sticker ────────────────────────────────────────────────────────────

  async function sendSticker(stickerPath: string) {
    if (!conversationId || sending) return;
    setSending(true);
    setSendError(null);
    setShowStickers(false);

    const optimisticId = `opt-${Date.now()}`;
    const optimistic: Message = {
      id: optimisticId,
      conversation_id: conversationId,
      sender_id: currentUserId,
      message_type: "sticker",
      body: null,
      sticker_path: stickerPath,
      created_at: new Date().toISOString(),
      delivered_at: null,
      seen_at: null,
      expires_at: null,
      deleted_at: null,
    };
    setMessages((prev) => [...prev, optimistic]);

    const { data, error } = await supabase
      .from("messages")
      .insert({
        conversation_id: conversationId,
        sender_id: currentUserId,
        message_type: "sticker",
        sticker_path: stickerPath,
      })
      .select("id, conversation_id, sender_id, message_type, body, sticker_path, created_at, delivered_at, seen_at, expires_at, deleted_at")
      .single();

    if (error) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      setSendError(error.message || "Failed to send sticker.");
    } else {
      setMessages((prev) =>
        prev.map((m) => (m.id === optimisticId ? (data as Message) : m))
      );
    }
    setSending(false);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void sendText();
    }
  }

  function insertEmoji(emoji: string) {
    const el = textareaRef.current;
    if (!el) { setBody((b) => b + emoji); return; }
    const start = el.selectionStart ?? body.length;
    const end   = el.selectionEnd   ?? body.length;
    const next  = body.slice(0, start) + emoji + body.slice(end);
    setBody(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  const composerDisabled = isArchived || sending;

  // C-4: Filter per-user hidden messages before render. Cleared-conversation
  // cutoff also hides older pages fetched after a "Clear chat for me".
  const clearCutoff = conversationId ? clearedBefore[conversationId] : undefined;
  const visibleMessages = messages.filter(
    (m) => !hiddenMsgIds.has(m.id) && !(clearCutoff && m.created_at <= clearCutoff)
  );

  if (loadingConv) {
    return (
      <div className="chat-loading">
        <span>✦</span>
        <p>Opening conversation...</p>
      </div>
    );
  }

  if (convError) {
    return (
      <div className="chat-error-state">
        <span>☾</span>
        <p>{convError}</p>
        <button className="small-pixel-button" onClick={onBack}>← BACK</button>
      </div>
    );
  }

  return (
    <div className="chat-window">

      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div className="chat-header">
        {onBack && (
          <button className="chat-back-btn" onClick={onBack} title="Back">←</button>
        )}
        <div className="chat-header-avatar">
          <Image
            src={resolvedRecipient.avatar_path || "/avatars/penguin.jpg"}
            alt=""
            fill
            sizes="40px"
            unoptimized
          />
        </div>
        <div className="chat-header-info">
          <strong>
            {isArchived ? "Deleted account" : `@${resolvedRecipient.username}`}
          </strong>
          <span className="chat-header-status">
            {isArchived ? (
              "Account deleted"
            ) : (
              <>
                <PresenceDot userId={resolvedRecipient.id} />
                {resolvedRecipient.mood || "Around Hoshino"}
              </>
            )}
          </span>
        </div>
        {!isArchived && (
          <>
            <button
              className={`chat-header-timer-btn${disappearingCfg.mode !== "off" ? " timer-active" : ""}`}
              title="Disappearing messages"
              onClick={() => setShowDisappearing((v) => !v)}
            >
              {disappearingCfg.mode !== "off" ? "⏱" : "⧖"}
            </button>
            <div
              className={`chat-realtime-dot chat-realtime-${realtimeStatus}`}
              title={realtimeStatus}
            />
          </>
        )}
        <div className="chat-header-menu-wrap" ref={chatHeaderMenuRef}>
          <button
            className="chat-header-menu-btn"
            title="Conversation options"
            aria-haspopup="true"
            aria-expanded={showHeaderMenu}
            onClick={() => setShowHeaderMenu((v) => !v)}
          >⋯</button>
          {showHeaderMenu && (
            <div className="chat-header-menu" role="menu">
              <button
                role="menuitem"
                onClick={() => {
                  setShowHeaderMenu(false);
                  setConfirmClear(false);
                  setSelecting(true);
                }}
              >Select messages</button>
              <button
                role="menuitem"
                className="msg-action-danger"
                onClick={() => {
                  setShowHeaderMenu(false);
                  setConfirmClear(true);
                }}
              >Clear chat for me</button>
            </div>
          )}
        </div>
      </div>

      {/* ── Archived notice ────────────────────────────────────────────────── */}
      {isArchived && (
        <div className="chat-archived-notice">
          ☾ This account has been deleted. This conversation is now read-only.
        </div>
      )}

      {/* ── C-1: Disappearing settings panel (renders below header when open) */}
      {showDisappearing && conversationId && !isArchived && (
        <DisappearingSettings
          conversationId={conversationId}
          current={disappearingCfg}
          onClose={() => setShowDisappearing(false)}
          onSaved={(cfg) => {
            setDisappearingCfg(cfg);
            setShowDisappearing(false);
          }}
        />
      )}

      {/* ── Bulk-selection bar ─────────────────────────────────────────────── */}
      {selecting && (
        <div className="selection-bar">
          {confirmDeleteSelected ? (
            <>
              <span>
                Delete {selectedIds.size} message{selectedIds.size === 1 ? "" : "s"} for you?
                They will still be visible to the other person.
              </span>
              <button className="small-pixel-button" disabled={bulkBusy} onClick={() => setConfirmDeleteSelected(false)}>CANCEL</button>
              <button className="delete-confirm-btn" disabled={bulkBusy || selectedIds.size === 0} onClick={() => void deleteSelectedForMe()}>
                {bulkBusy ? "..." : "DELETE FOR ME"}
              </button>
            </>
          ) : (
            <>
              <span>{selectedIds.size} selected</span>
              <button className="small-pixel-button" onClick={exitSelecting}>Cancel</button>
              <button className="delete-confirm-btn" disabled={selectedIds.size === 0} onClick={() => setConfirmDeleteSelected(true)}>
                Delete selected for me
              </button>
            </>
          )}
        </div>
      )}

      {/* ── Clear-chat confirmation ────────────────────────────────────────── */}
      {confirmClear && conversationId && (
        <div className="selection-bar">
          <span>
            Clear all messages from your view of this chat? The other person will
            still see them, and new messages will appear normally.
          </span>
          <button className="small-pixel-button" disabled={bulkBusy} onClick={() => setConfirmClear(false)}>CANCEL</button>
          <button className="delete-confirm-btn" disabled={bulkBusy} onClick={() => void handleClearChatForMe()}>
            {bulkBusy ? "..." : "CLEAR CHAT"}
          </button>
        </div>
      )}

      {/* ── Messages body ──────────────────────────────────────────────────── */}
      <div className="chat-scroll-wrap">
      <div className="chat-body" ref={scrollRef} onScroll={handleBodyScroll}>
        {hasOlder && (
          <button
            className="load-older-btn"
            onClick={() => void loadOlderMessages()}
            disabled={loadingOlder}
          >
            {loadingOlder ? "Loading..." : "↑ Load older messages"}
          </button>
        )}

        {loadingMsgs ? (
          <div className="chat-loading-inline"><span>✦</span> Loading messages...</div>
        ) : visibleMessages.length === 0 ? (
          <div className="chat-empty-state">
            <span>✿</span>
            <p>No messages yet. Say hello!</p>
          </div>
        ) : (
          visibleMessages.map((msg, i) => {
            const isOwn = msg.sender_id === currentUserId;
            const isOptimistic = msg.id.startsWith("opt-");
            const selectable = isSelectable(msg);
            const isSelected = selectedIds.has(msg.id);
            const prevMsg = visibleMessages[i - 1];
            const showDate = i === 0 || !isSameDay(prevMsg.created_at, msg.created_at);

            // ── C-6: System notice (setting-change announcements) ─────────────
            if (msg.message_type === "system") {
              return (
                <div key={msg.id}>
                  {showDate && (
                    <div className="chat-date-separator">
                      <span>{formatDateLabel(msg.created_at)}</span>
                    </div>
                  )}
                  <div className="msg-system">
                    <span>{msg.body}</span>
                  </div>
                </div>
              );
            }

            return (
              <div key={msg.id}>
                {showDate && (
                  <div className="chat-date-separator">
                    <span>{formatDateLabel(msg.created_at)}</span>
                  </div>
                )}

                <div
                  className={`chat-message-row ${isOwn ? "msg-own" : "msg-other"}${selecting && selectable ? " row-selectable" : ""}`}
                  onClick={selecting && selectable ? () => toggleSelected(msg.id) : undefined}
                >
                  {selecting && selectable && (
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isSelected}
                      aria-label={isSelected ? "Deselect message" : "Select message"}
                      className={`msg-select-check${isSelected ? " checked" : ""}`}
                      onClick={(e) => { e.stopPropagation(); toggleSelected(msg.id); }}
                    >{isSelected ? "✓" : ""}</button>
                  )}
                  {!isOwn && (
                    <div className="msg-avatar">
                      <Image
                        src={resolvedRecipient.avatar_path || "/avatars/penguin.jpg"}
                        alt=""
                        fill
                        sizes="28px"
                        unoptimized
                      />
                    </div>
                  )}

                  <div className="msg-bubble-wrap">
                    {/* ── C-5: Bubble content with deleted + expiry states ── */}
                    <div className={[
                      "msg-bubble",
                      isOwn ? "msg-bubble-own" : "msg-bubble-other",
                      isOptimistic ? "msg-bubble-sending" : "",
                      msg.message_type === "deleted" ? "msg-bubble-deleted" : "",
                      isSelected ? "msg-bubble-selected" : "",
                    ].filter(Boolean).join(" ")}>
                      {msg.message_type === "deleted" ? (
                        <span className="msg-text msg-deleted-text">☾ This message was deleted.</span>
                      ) : msg.message_type === "sticker" && msg.sticker_path ? (
                        <div className="msg-sticker">
                          <Image
                            src={msg.sticker_path}
                            alt="sticker"
                            width={96}
                            height={96}
                            unoptimized
                          />
                        </div>
                      ) : (
                        <span className="msg-text">{msg.body}</span>
                      )}
                    </div>

                    <div className="msg-meta">
                      <span className="msg-time">{formatTime(msg.created_at)}</span>
                      {isOwn && <StatusTick msg={msg} isOptimistic={isOptimistic} />}
                      {/* ── C-2: Expiry badge ─────────────────────────────── */}
                      {msg.expires_at && !isOptimistic && (
                        <ExpiryBadge expiresAt={msg.expires_at} />
                      )}
                    </div>

                    {/* ── C-8: Confirm delete dialog ──────────────────────── */}
                    {confirmDeleteId === msg.id && (
                      <div className="msg-confirm-delete">
                        <span>Delete for everyone? This cannot be undone.</span>
                        <div className="msg-confirm-delete-actions">
                          <button className="small-pixel-button" onClick={() => setConfirmDeleteId(null)}>CANCEL</button>
                          <button className="delete-confirm-btn" onClick={() => void handleDeleteForEveryone(msg.id)}>DELETE ✦</button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* ── C-3: Message action menu ──────────────────────────── */}
                  {!selecting && (
                    <MsgActions
                      msg={msg}
                      isOwn={isOwn}
                      onDeleteForMe={handleDeleteForMe}
                      onDeleteForEveryone={(id) => setConfirmDeleteId(id)}
                    />
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
      {newMessagesBelow > 0 && (
        <button type="button" className="new-messages-pill" onClick={jumpToLatest}>
          ↓ {newMessagesBelow} new message{newMessagesBelow === 1 ? "" : "s"}
        </button>
      )}
      </div>

      {/* ── Send error ─────────────────────────────────────────────────────── */}
      {sendError && (
        <div className="chat-send-error">⚠ {sendError}</div>
      )}

      {/* ── Composer ───────────────────────────────────────────────────────── */}
      <div className={`chat-composer ${isArchived ? "chat-composer-archived" : ""}`}>
        {/* Sticker button */}
        <button
          type="button"
          className="composer-sticker-btn"
          title="Send a sticker"
          onClick={() => !isArchived && setShowStickers(true)}
          disabled={composerDisabled}
        >
          ✿
        </button>

        {/* C-7: Emoji button */}
        <button
          type="button"
          className="composer-emoji-btn"
          title="Insert emoji"
          onClick={() => !isArchived && setShowEmoji((v) => !v)}
          disabled={composerDisabled}
        >
          ☺
        </button>

        <textarea
          ref={textareaRef}
          className="composer-input"
          value={body}
          onChange={(e) => !isArchived && setBody(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={
            isArchived
              ? "This conversation is read-only."
              : "Type a message… (Enter to send, Shift+Enter for newline)"
          }
          rows={1}
          maxLength={4000}
          disabled={composerDisabled}
        />

        <button
          type="button"
          className="composer-send-btn"
          onClick={() => void sendText()}
          disabled={!body.trim() || composerDisabled}
          title="Send"
        >
          {sending ? "…" : "▶"}
        </button>

        {/* C-7: Emoji picker popover */}
        {showEmoji && (
          <EmojiPicker
            onEmojiClick={(emoji) => { insertEmoji(emoji); setShowEmoji(false); }}
            onClose={() => setShowEmoji(false)}
          />
        )}
      </div>

      {/* Sticker picker */}
      {showStickers && (
        <AssetPicker
          mode="sticker"
          onClose={() => setShowStickers(false)}
          onChoose={(asset: AvatarAsset | StickerAsset) => {
            void sendSticker(asset.src);
          }}
        />
      )}
    </div>
  );
}
