"use client";

import { useEffect, useRef } from "react";
import EmojiPickerReact, { Theme, EmojiStyle } from "emoji-picker-react";

type Props = {
  onEmojiClick: (emoji: string) => void;
  onClose: () => void;
};

export default function EmojiPicker({ onEmojiClick, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("mousedown", handleClick);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("keydown", handleKey);
    };
  }, [onClose]);

  return (
    <div ref={ref} className="emoji-picker-wrap">
      <EmojiPickerReact
        theme={Theme.DARK}
        emojiStyle={EmojiStyle.NATIVE}
        onEmojiClick={(data) => onEmojiClick(data.emoji)}
        lazyLoadEmojis
        searchPlaceholder="Search emoji…"
        width={320}
        height={380}
      />
    </div>
  );
}
