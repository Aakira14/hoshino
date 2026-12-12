"use client";

import { useMemo, useState } from "react";
import Image from "next/image";
import {
  avatarChoices,
  characterAvatars,
  portraitAvatars,
  stickerPacks,
  stickers,
  type AvatarAsset,
  type StickerAsset
} from "@/lib/sticker-catalog";

type Props = {
  mode: "avatar" | "sticker";
  onChoose: (asset: AvatarAsset | StickerAsset) => void;
  onClose?: () => void;
};

export default function AssetPicker({ mode, onChoose, onClose }: Props) {
  const [activePack, setActivePack] = useState("all");
  const [search, setSearch] = useState("");

  const baseAssets = useMemo(() => {
    if (mode === "avatar") {
      if (activePack === "portraits") return portraitAvatars;
      if (activePack === "characters") return characterAvatars;
      if (activePack === "all") return avatarChoices;
      return stickers
        .filter((s) => s.pack === activePack)
        .map((s) => ({ id: `sticker-${s.id}`, name: s.name, src: s.src }));
    }
    return activePack === "all" ? stickers : stickers.filter((s) => s.pack === activePack);
  }, [activePack, mode]);

  const assets = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return baseAssets;
    return baseAssets.filter((a) => a.name.toLowerCase().includes(q));
  }, [baseAssets, search]);

  return (
    <div
      className="asset-picker-backdrop"
      role="presentation"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}
    >
      <section
        className="asset-picker-window"
        role="dialog"
        aria-modal="true"
        aria-label={mode === "avatar" ? "Choose profile picture" : "Sticker pack"}
      >
        <header className="asset-picker-titlebar">
          <span>{mode === "avatar" ? "✿ CHOOSE YOUR HOSHINO AVATAR" : "✦ STICKER LIBRARY"}</span>
          <button type="button" aria-label="Close picker" onClick={onClose}>×</button>
        </header>

        <div className="asset-picker-intro">
          <strong>{mode === "avatar" ? "Pick a little friend for your profile." : "Your sticker collection."}</strong>
          <span>The same sticker art can be used for your avatar and, later, inside chats.</span>
        </div>

        <div className="asset-pack-tabs">
          <button type="button" className={activePack === "all" ? "selected" : ""} onClick={() => { setActivePack("all"); setSearch(""); }}>ALL</button>
          {mode === "avatar" && (
            <>
              <button type="button" className={activePack === "portraits" ? "selected" : ""} onClick={() => { setActivePack("portraits"); setSearch(""); }}>PORTRAITS</button>
              <button type="button" className={activePack === "characters" ? "selected" : ""} onClick={() => { setActivePack("characters"); setSearch(""); }}>CHARACTERS</button>
            </>
          )}
          {stickerPacks.map((pack) => (
            <button key={pack.id} type="button" className={activePack === pack.id ? "selected" : ""} onClick={() => { setActivePack(pack.id); setSearch(""); }}>
              {pack.label.toUpperCase()}
            </button>
          ))}
        </div>

        <div className="asset-picker-search">
          <span>⌕</span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search..."
            aria-label="Search assets"
          />
          {search && <button type="button" onClick={() => setSearch("")} aria-label="Clear search">×</button>}
        </div>

        <div className="asset-grid">
          {assets.length === 0 ? (
            <p className="empty-state">No results for &ldquo;{search}&rdquo;</p>
          ) : (
            assets.map((asset) => (
              <button type="button" className="asset-tile" key={asset.id} onClick={() => onChoose(asset)}>
                <span className="asset-image-wrap">
                  <Image src={asset.src} alt={asset.name} fill sizes="100px" unoptimized />
                </span>
                <span>{asset.name}</span>
              </button>
            ))
          )}
        </div>

        <footer className="asset-picker-footer">
          <span>{assets.length} {mode === "avatar" ? "avatar choices" : "stickers"} {search ? "found" : "available"}</span>
          <button type="button" className="small-pixel-button" onClick={onClose}>CLOSE</button>
        </footer>
      </section>
    </div>
  );
}
