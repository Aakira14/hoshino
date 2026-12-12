import catalog from "../../public/stickers/catalog.json";

export type StickerAsset = {
  id: string;
  name: string;
  pack: string;
  packLabel: string;
  src: string;
  kind: "sticker";
};

export type AvatarAsset = {
  id: string;
  name: string;
  src: string;
  group?: string;
};

export const stickerPacks = catalog.packs;
export const stickers = catalog.stickers as StickerAsset[];
export const uploadedAvatars = catalog.avatars as AvatarAsset[];

export const portraitAvatars = uploadedAvatars.filter((a) => a.group === "portraits" || !a.group);
export const characterAvatars = uploadedAvatars.filter((a) => a.group === "characters");

export const avatarChoices: AvatarAsset[] = [
  ...uploadedAvatars,
  ...stickers.map((sticker) => ({
    id: `sticker-${sticker.id}`,
    name: sticker.name,
    src: sticker.src
  }))
];
