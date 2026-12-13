"use client";

import Image from "next/image";
import type { FormEvent } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import AssetPicker from "@/components/AssetPicker";
import ChatWindow from "@/components/ChatWindow";
import ConversationList from "@/components/ConversationList";
import DeleteAccountModal from "@/components/DeleteAccountModal";
import NotificationBell from "@/components/NotificationBell";
import { PresenceProvider } from "@/components/PresenceContext";
import { createClient } from "@/lib/supabase/client";
import type { AvatarAsset, StickerAsset } from "@/lib/sticker-catalog";

type Member = {
  id: string;
  email: string;
  username: string;
  avatarPath: string;
  mood: string;
};
type ProfileRow = { id: string; username: string; avatar_path: string | null; mood: string | null };

type View = "messages" | "explore" | "settings" | "stickers";

export default function HoshinoDashboard({ user }: { user: Member }) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [view, setView] = useState<View>("messages");
  const [profile, setProfile] = useState<ProfileRow>({
    id: user.id, username: user.username, avatar_path: user.avatarPath, mood: user.mood
  });
  const [contacts, setContacts] = useState<ProfileRow[]>([]);
  const [explore, setExplore] = useState<ProfileRow[]>([]);
  const [search, setSearch] = useState("");
  const [selectedContact, setSelectedContact] = useState<ProfileRow | null>(null);
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [picker, setPicker] = useState<"avatar" | "sticker" | null>(null);
  const [toast, setToast] = useState("");
  const [loadingExplore, setLoadingExplore] = useState(false);
  const [loadingContacts, setLoadingContacts] = useState(true);
  const [saving, setSaving] = useState(false);
  const [usernameDraft, setUsernameDraft] = useState(user.username);
  const [moodDraft, setMoodDraft] = useState(user.mood);
  const [newPassword, setNewPassword] = useState("");
  const [busySignOut, setBusySignOut] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const [showDeleteModal, setShowDeleteModal] = useState(false);

  const showToast = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => setToast(""), 2600);
  }, []);

  const loadProfile = useCallback(async () => {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, username, avatar_path, mood")
      .eq("id", user.id)
      .maybeSingle();

    if (error) { showToast("Couldn't load your profile. Check the SQL setup."); return; }
    if (data) {
      const row = data as ProfileRow;
      setProfile(row);
      setUsernameDraft(row.username);
      setMoodDraft(row.mood ?? "Just exploring");
    }
  }, [showToast, supabase, user.id]);

  const loadContacts = useCallback(async () => {
    setLoadingContacts(true);
    const { data: links, error: linkError } = await supabase
      .from("contacts").select("contact_id").eq("user_id", user.id);

    if (linkError) {
      showToast("Couldn't load contacts. Check the database migration.");
      setLoadingContacts(false);
      return;
    }
    const ids = (links ?? []).map((link: { contact_id: string }) => link.contact_id);
    if (ids.length === 0) { setContacts([]); setLoadingContacts(false); return; }

    const { data, error } = await supabase
      .from("profiles").select("id, username, avatar_path, mood")
      .in("id", ids).order("username", { ascending: true });

    if (error) showToast("Couldn't load your contacts.");
    else setContacts((data ?? []) as ProfileRow[]);
    setLoadingContacts(false);
  }, [showToast, supabase, user.id]);

  const loadExplore = useCallback(async () => {
    setLoadingExplore(true);
    const { data, error } = await supabase
      .from("profiles").select("id, username, avatar_path, mood")
      .neq("id", user.id).order("username", { ascending: true });

    if (error) showToast("Couldn't load Explore. Check profile table permissions.");
    else setExplore((data ?? []) as ProfileRow[]);
    setLoadingExplore(false);
  }, [showToast, supabase, user.id]);

  useEffect(() => {
    async function init() { await loadProfile(); await loadContacts(); }
    void init();
  }, [loadProfile, loadContacts]);

  useEffect(() => {
    async function fetchExplore() { if (view === "explore") await loadExplore(); }
    void fetchExplore();
  }, [view, loadExplore]);

  const filteredContacts = contacts.filter((p) => p.username.toLowerCase().includes(search.toLowerCase()));
  const filteredExplore = explore.filter((p) => p.username.toLowerCase().includes(search.toLowerCase()));

  async function addContact(person: ProfileRow) {
    const { error } = await supabase.from("contacts").insert({ user_id: user.id, contact_id: person.id });
    if (error && error.code !== "23505") { showToast(error.message || "Couldn't add this person."); return; }
    await loadContacts();
    showToast(error ? `@${person.username} is already in your list.` : `@${person.username} added ✦`);
    setView("messages"); setSelectedContact(person); setSelectedConversationId(null); setSearch("");
  }

  async function chooseAvatar(asset: AvatarAsset | StickerAsset) {
    setSaving(true);
    const { error } = await supabase.from("profiles").update({ avatar_path: asset.src }).eq("id", user.id);
    if (error) showToast("Couldn't save your avatar. Check your profile update policy.");
    else { setProfile((c) => ({ ...c, avatar_path: asset.src })); showToast("Profile picture updated ✿"); }
    setSaving(false); setPicker(null);
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanUsername = usernameDraft.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(cleanUsername)) {
      showToast("Username must be 3–20 characters: letters, numbers or _."); return;
    }
    setSaving(true);
    const { error } = await supabase.from("profiles")
      .update({ username: cleanUsername, mood: moodDraft.trim().slice(0, 40) || "Just exploring" })
      .eq("id", user.id);
    if (error) showToast(error.code === "23505" ? "That username is already taken." : error.message);
    else { setProfile((c) => ({ ...c, username: cleanUsername, mood: moodDraft })); showToast("Your profile has been saved ✦"); }
    setSaving(false);
  }

  async function updatePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (newPassword.length < 8) { showToast("Use at least 8 characters for your new password."); return; }
    setSaving(true);
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) showToast(error.message);
    else { setNewPassword(""); showToast("Password updated successfully ✦"); }
    setSaving(false);
  }

  // ── Inbox-level delivery listener ──────────────────────────────────────────
  // Acknowledges delivery for messages in any conversation, even when that
  // conversation is not currently open. This ensures the sender sees Delivered
  // as soon as the recipient's app is running, not only when they open the chat.
  useEffect(() => {
    const channel = supabase
      .channel("inbox-delivery")
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
        },
        (payload) => {
          const msg = payload.new as {
            id: string;
            sender_id: string | null;
            conversation_id: string;
          };
          // Only acknowledge incoming messages (not our own)
          if (msg.sender_id !== user.id) {
            void supabase.rpc("mark_conversation_delivered", {
              p_conversation_id: msg.conversation_id,
            });
          }
        }
      )
      .subscribe();

    return () => { void supabase.removeChannel(channel); };
  }, [supabase, user.id]);

  async function signOut() {
    if (busySignOut) return;
    setBusySignOut(true);
    setSignOutError("");
    const { error } = await supabase.auth.signOut();
    if (error) {
      setBusySignOut(false);
      setSignOutError("Couldn't log out. Please try again.");
      return;
    }
    setShowLogoutConfirm(false);
    router.refresh();
  }

  function closeLogoutConfirm() {
    if (busySignOut) return;
    setShowLogoutConfirm(false);
    setSignOutError("");
  }

  // Escape closes the logout confirmation dialog
  useEffect(() => {
    if (!showLogoutConfirm) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !busySignOut) {
        setShowLogoutConfirm(false);
        setSignOutError("");
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [showLogoutConfirm, busySignOut]);

  // Accepts null for archived conversations (deleted participant)
  function openChat(contact: ProfileRow | null) {
    setSelectedContact(contact);
    setSelectedConversationId(null);
    setView("messages");
  }

  const activeTitle = view === "messages" ? "MESSAGES" : view === "explore" ? "EXPLORE PEOPLE" : view === "settings" ? "ACCOUNT OPTIONS" : "STICKER LIBRARY";

  return (
    <PresenceProvider currentUserId={user.id}>
    <main className="desktop-stage">
      <div className="app-shell">
        <header className="main-titlebar">
          <div className="main-logo"><span>✦</span> HOSHINO <small>星野</small></div>
          <nav className="main-nav" aria-label="Main navigation">
            <button className={view === "messages" ? "nav-active" : ""} onClick={() => { setView("messages"); setSearch(""); }}>MESSAGES</button>
            <button className={view === "explore" ? "nav-active" : ""} onClick={() => { setView("explore"); setSearch(""); }}>EXPLORE</button>
            <button className={view === "stickers" ? "nav-active" : ""} onClick={() => { setView("stickers"); setSearch(""); }}>STICKERS</button>
            <button className={view === "settings" ? "nav-active" : ""} onClick={() => { setView("settings"); setSearch(""); }}>OPTIONS</button>
          </nav>
          <NotificationBell userId={user.id} />
          <button className="window-exit" onClick={() => { setSignOutError(""); setShowLogoutConfirm(true); }} disabled={busySignOut} title="Log out" aria-label="Log out">↪</button>
        </header>

        <div className={view !== "messages" || selectedContact ? "app-body full-workspace" : "app-body"}>
          <aside className="sidebar">
            <section className="member-profile-card">
              <div className="member-avatar-frame">
                <button className="avatar-button" onClick={() => setPicker("avatar")} title="Choose profile picture">
                  <Image src={profile.avatar_path || "/avatars/penguin.jpg"} alt="Your profile avatar" fill sizes="180px" unoptimized />
                  <span className="avatar-edit-mark">✎</span>
                </button>
              </div>
              <div className="member-profile-info">
                <span className="micro-label">MY HOSHINO ID</span>
                <strong>@{profile.username}</strong>
                <span className="profile-email">{user.email}</span>
              </div>
              <button className="choose-avatar-link" onClick={() => setPicker("avatar")}>✿ CHANGE AVATAR</button>
            </section>

            <section className="sidebar-section contacts-section">
              <div className="section-heading"><span>MY FRIENDS</span><span>{contacts.length.toString().padStart(2, "0")}</span></div>
              <label className="pixel-search">
                <span>⌕</span>
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search friends..." />
              </label>
              <div className="contact-list">
                {loadingContacts ? <div className="empty-sidebar">Loading friends...</div> :
                  filteredContacts.length === 0 ? <div className="empty-sidebar">No friends yet.<br/>Visit Explore to find people ✦</div> :
                  filteredContacts.map((person) => (
                    <button key={person.id} className={`contact-row ${selectedContact?.id === person.id ? "contact-active" : ""}`} onClick={() => openChat(person)}>
                      <span className="contact-avatar"><Image src={person.avatar_path || "/avatars/penguin.jpg"} alt="" fill sizes="36px" unoptimized /></span>
                      <span className="contact-name">@{person.username}</span>
                      <span className="contact-presence">✦</span>
                    </button>
                  ))
                }
              </div>
              <button className="sidebar-add-button" onClick={() => setView("explore")}>＋ FIND PEOPLE</button>
            </section>

            <section className="sidebar-section mood-section">
              <div className="section-heading"><span>MY MOOD</span><span>✧</span></div>
              <div className="mood-chip">{profile.mood || "Just exploring"}</div>
              <button className="sidebar-add-button muted" onClick={() => setView("settings")}>EDIT MY PROFILE</button>
            </section>

            <div className="sidebar-bottom-note">
              <span>✿</span>
              <div><strong>YOUR LITTLE UNIVERSE</strong><small>Made of pixels & little dreams</small></div>
            </div>
          </aside>

          <section className="workspace">
            <div className="workspace-tabs">
              <span className="tab-light">{activeTitle}</span>
              <span className="workspace-account">SIGNED IN AS @{profile.username}</span>
            </div>

            {view === "messages" && (
              <section className="workspace-content messages-area">
                {selectedContact !== undefined && selectedContact !== null ? (
                  <ChatWindow
                    currentUserId={user.id}
                    recipient={selectedContact}
                    onBack={() => { setSelectedContact(null); setSelectedConversationId(null); }}
                  />
                ) : (
                  <div className="messages-layout">
                    <div className="messages-conv-panel">
                      <div className="messages-conv-header"><span>CONVERSATIONS</span></div>
                      <ConversationList
                        currentUserId={user.id}
                        contacts={contacts}
                        selectedConversationId={selectedConversationId}
                        onSelectContact={(contact) => openChat(contact)}
                      />
                    </div>
                    <div className="messages-empty-panel">
                      <div className="coming-chat">
                        <div className="empty-star-map" aria-hidden="true"><span>✦</span><span>✧</span><span>☾</span><span>✿</span><span>✧</span></div>
                        <p className="eyebrow">WELCOME TO HOSHINO</p>
                        <h1>Your universe is yours.</h1>
                        <p>Select a conversation or find new people in Explore.</p>
                        <button className="pixel-submit compact" onClick={() => setView("explore")}>EXPLORE HOSHINO ✦</button>
                      </div>
                    </div>
                  </div>
                )}
              </section>
            )}

            {view === "explore" && (
              <section className="workspace-content explore-area">
                <div className="panel-heading">
                  <div><p className="eyebrow">MEET PEOPLE</p><h1>Explore Hoshino</h1><p>Real registered members, sorted alphabetically.</p></div>
                  <span className="explore-count">{explore.length} MEMBERS</span>
                </div>
                <label className="explore-search"><span>⌕</span><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by username..." /></label>
                {loadingExplore ? <p className="empty-state">Looking for members...</p> :
                  filteredExplore.length === 0 ? (
                    <div className="no-members"><span>☾</span><strong>No other members here yet.</strong><p>When someone creates a Hoshino account, their public username will appear here.</p></div>
                  ) : (
                    <div className="member-grid">
                      {filteredExplore.map((person) => {
                        const alreadyAdded = contacts.some((c) => c.id === person.id);
                        return (
                          <article className="member-tile" key={person.id}>
                            <div className="member-tile-avatar"><Image src={person.avatar_path || "/avatars/penguin.jpg"} alt="" fill sizes="80px" unoptimized /></div>
                            <strong>@{person.username}</strong>
                            <span>{person.mood || "Around Hoshino"}</span>
                            <button className="small-pixel-button" disabled={alreadyAdded} onClick={() => void addContact(person)}>
                              {alreadyAdded ? "ADDED ✓" : "ADD PERSON ＋"}
                            </button>
                          </article>
                        );
                      })}
                    </div>
                  )
                }
              </section>
            )}

            {view === "stickers" && (
              <section className="workspace-content sticker-library-area">
                <div className="panel-heading"><div><p className="eyebrow">LITTLE EXPRESSIONS</p><h1>Sticker library</h1><p>Choose any sticker as a future chat sticker or your profile picture.</p></div><button className="small-pixel-button" onClick={() => setPicker("avatar")}>CHOOSE PROFILE PIC</button></div>
                <div className="sticker-library-preview">
                  <button className="sticker-preview-card" onClick={() => setPicker("sticker")}><span>✿</span><strong>OPEN STICKER PACKS</strong><small>126 sticker images across six collections</small></button>
                  <button className="sticker-preview-card" onClick={() => setPicker("avatar")}><span>♡</span><strong>PROFILE PICTURE PICKER</strong><small>Use the same sticker art as your avatar</small></button>
                </div>
                <div className="pack-preview-grid">
                  <article><Image src="/stickers/packs/pink.webp" alt="Pink Kawaii sticker sheet" width={180} height={280} /><strong>PINK KAWAII</strong></article>
                  <article><Image src="/stickers/packs/blue.webp" alt="Blue Galaxy sticker sheet" width={180} height={280} /><strong>BLUE GALAXY</strong></article>
                  <article><Image src="/stickers/packs/green.webp" alt="Green Garden sticker sheet" width={180} height={280} /><strong>GREEN GARDEN</strong></article>
                </div>
              </section>
            )}

            {view === "settings" && (
              <section className="workspace-content settings-area">
                <div className="panel-heading"><div><p className="eyebrow">ACCOUNT CONTROL ROOM</p><h1>My settings</h1><p>Update your Hoshino identity and sign-in details.</p></div></div>
                <div className="settings-columns">
                  <form className="settings-card" onSubmit={saveProfile}>
                    <h2>PROFILE DETAILS</h2>
                    <div className="settings-avatar-row">
                      <div className="settings-avatar"><Image src={profile.avatar_path || "/avatars/penguin.jpg"} alt="" fill sizes="75px" unoptimized /></div>
                      <button type="button" className="small-pixel-button" onClick={() => setPicker("avatar")}>CHOOSE AVATAR</button>
                    </div>
                    <label><span>USERNAME</span><input value={usernameDraft} onChange={(e) => setUsernameDraft(e.target.value)} minLength={3} maxLength={20} /></label>
                    <label><span>EMAIL ADDRESS</span><input value={user.email} disabled /></label>
                    <label><span>MOOD / STATUS</span><input value={moodDraft} onChange={(e) => setMoodDraft(e.target.value)} maxLength={40} /></label>
                    <button className="pixel-submit" disabled={saving}>{saving ? "SAVING..." : "SAVE PROFILE ✦"}</button>
                  </form>
                  <form className="settings-card" onSubmit={updatePassword}>
                    <h2>CHANGE PASSWORD</h2>
                    <p className="settings-helper">Your password is handled by Supabase Auth. Hoshino never stores or emails it in plain text.</p>
                    <label><span>NEW PASSWORD</span><input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} minLength={8} autoComplete="new-password" placeholder="At least 8 characters" required /></label>
                    <button className="pixel-submit" disabled={saving}>{saving ? "SAVING..." : "UPDATE PASSWORD ✦"}</button>
                    <div className="account-email-note"><strong>ACCOUNT EMAIL</strong><span>{user.email}</span><small>Email changes will be added with re-verification in a later security pass.</small></div>
                  </form>
                </div>

                {/* Account Management — danger zone */}
                <div className="settings-danger-zone">
                  <div className="danger-zone-header">
                    <span>☾</span>
                    <div>
                      <strong>ACCOUNT MANAGEMENT</strong>
                      <small>Permanent and irreversible actions</small>
                    </div>
                  </div>
                  <div className="danger-zone-body">
                    <p className="danger-zone-desc">
                      Deleting your account permanently removes your profile, username and contact list.
                      Your previously sent messages will remain visible to other participants as <strong>Deleted account</strong>.
                      This cannot be undone.
                    </p>
                    <button
                      type="button"
                      className="delete-account-btn"
                      onClick={() => setShowDeleteModal(true)}
                    >
                      DELETE MY ACCOUNT
                    </button>
                  </div>
                </div>
              </section>
            )}

            <footer className="workspace-statusbar"><span><i className="status-led" /> HOSHINO ACCOUNT: CONNECTED</span><span>✦ MADE OF PIXELS & LITTLE DREAMS ✦</span><span>MEMBERS: {contacts.length.toString().padStart(2,"00")}</span></footer>
          </section>
        </div>

        {toast && <div className="toast-message">✦ {toast}</div>}

        {showDeleteModal && (
          <DeleteAccountModal
            userEmail={user.email}
            onClose={() => setShowDeleteModal(false)}
          />
        )}

        {showLogoutConfirm && (
          <div
            className="asset-picker-backdrop"
            role="presentation"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) closeLogoutConfirm();
            }}
          >
            <section className="logout-modal" role="dialog" aria-modal="true" aria-labelledby="logout-modal-title">
              <header className="logout-modal-header">
                <span id="logout-modal-title">☾ LOG OUT?</span>
                <button type="button" aria-label="Close" onClick={closeLogoutConfirm} disabled={busySignOut}>×</button>
              </header>
              <div className="delete-modal-body">
                <p className="logout-question">Are you sure you want to log out?</p>
                {signOutError && <p className="delete-error">⚠ {signOutError}</p>}
                <div className="delete-modal-actions">
                  <button type="button" className="small-pixel-button" onClick={closeLogoutConfirm} disabled={busySignOut} autoFocus>
                    CANCEL
                  </button>
                  <button type="button" className="delete-confirm-btn" onClick={() => void signOut()} disabled={busySignOut}>
                    {busySignOut ? "LOGGING OUT..." : "LOG OUT"}
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}

        {picker && (
          <AssetPicker
            mode={picker}
            onClose={() => setPicker(null)}
            onChoose={(asset) => {
              if (picker === "avatar") {
                void chooseAvatar(asset);
              } else {
                showToast(`${asset.name} selected — use the sticker button in a chat to send stickers.`);
                setPicker(null);
              }
            }}
          />
        )}
      </div>
      <div className="desktop-caption">HOSHINO.EXE <span>— a little universe of conversations —</span></div>
    </main>
    </PresenceProvider>
  );
}
