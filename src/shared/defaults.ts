import type { EmailSettings, Kind, WatermarkSettings } from "./types";

export const DEFAULT_WATERMARK: WatermarkSettings = {
  size: 0.35,
  opacity: 0.45,
  position: "center",
  colour: "white",
  logo: null,
  version: 1,
};

export const DEFAULT_EMAIL: EmailSettings = {
  fromName: "VeganBuzz",
  replyTo: "hello@veganbuzz.com.au",
  notifyEmail: "hello@veganbuzz.com.au",
  notifyOnSelection: true,
  notifyOnComment: true,
  notifyOnDownload: false,
  proofingSubject: "Your photos are ready to choose from: {collection}",
  proofingMessage:
    "Hi {client},\n\nYour proofing gallery is ready. Tap the heart on the photos and videos you'd like us to finish, and leave a comment on any you'd like changed. When you're done, press \"Send my selection\" and we'll get started.",
  deliverySubject: "Your photos are ready: {collection}",
  deliveryMessage:
    "Hi {client},\n\nYour finished photos and videos are ready. You can download them one by one, or all together with \"Download all\".",
  signature: "Thanks,\nAndy\nVeganBuzz · veganbuzz.com.au",
};

/** What a new collection starts with, by kind. */
export function kindDefaults(kind: Kind) {
  return kind === "proofing"
    ? { allowDownload: false, allowFavourites: true, allowComments: true, watermark: true }
    : { allowDownload: true, allowFavourites: false, allowComments: false, watermark: false };
}
