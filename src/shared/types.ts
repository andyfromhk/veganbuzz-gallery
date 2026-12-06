// Shapes shared by the Worker and the two pages.

export type Kind = "proofing" | "delivery";
export type Status = "draft" | "published";
export type MediaKind = "image" | "video";

export type WatermarkPosition = "center" | "bottom-right" | "bottom-left" | "top-right" | "top-left" | "tiled";
export type WatermarkColour = "white" | "dark" | "original";

export interface WatermarkSettings {
  /** Logo width as a share of the photo's width, 0.05 to 0.9. */
  size: number;
  /** 0.05 to 1. */
  opacity: number;
  position: WatermarkPosition;
  colour: WatermarkColour;
  /** A logo uploaded in Settings (stored in R2), or null for the VeganBuzz logo. */
  logo: string | null;
  /** Raised on every change: previews made with an older version get remade. */
  version: number;
}

export interface EmailSettings {
  /** Shown as the sender's name. */
  fromName: string;
  /** Replies go here. */
  replyTo: string;
  /** Where your own notifications go. */
  notifyEmail: string;
  notifyOnSelection: boolean;
  notifyOnComment: boolean;
  notifyOnDownload: boolean;
  proofingSubject: string;
  proofingMessage: string;
  deliverySubject: string;
  deliveryMessage: string;
  signature: string;
}

export interface Settings {
  watermark: WatermarkSettings;
  email: EmailSettings;
}

/** A photo or video in a set, as either page sees it. */
export interface Item {
  id: string;
  setId: string;
  assetId: string;
  kind: MediaKind;
  filename: string;
  width: number;
  height: number;
  duration: number | null;
  size: number;
  /** Grid image (about 900px wide). Null while it's being prepared. */
  thumb: string | null;
  /** Lightbox image (2048px on the long side). */
  large: string | null;
  /** The video itself, for playing. */
  video: string | null;
  favourite: boolean;
  comments: number;
  /** Admin only: how many visitors favourited it, and who. */
  favouritedBy?: string[];
  /** Admin only: the watermark version of its watermarked previews. */
  wmVersion?: number;
  hasPreview?: boolean;
  createdAt?: string;
}

export interface GallerySet {
  id: string;
  name: string;
  count: number;
}

export interface Comment {
  id: string;
  itemId: string;
  author: string;
  fromAdmin: boolean;
  body: string;
  createdAt: string;
  mine?: boolean;
}

/** What the client page gets before it's let in. */
export interface GalleryInfo {
  name: string;
  clientName: string;
  eventDate: string | null;
  kind: Kind;
  needsPassword: boolean;
  needsEmail: boolean;
  /** Let in already (a valid access cookie, or an admin preview). */
  allowed: boolean;
  /** Draft or expired: nobody but you can open it. */
  unavailable: "draft" | "expired" | null;
  preview: boolean;
  /** From a personal email link. */
  invitedEmail: string | null;
}

export interface GalleryContent {
  name: string;
  clientName: string;
  eventDate: string | null;
  kind: Kind;
  message: string;
  features: { download: boolean; favourites: boolean; comments: boolean; filenames: boolean; watermark: boolean };
  watermark: WatermarkSettings | null;
  cover: { large: string | null; thumb: string | null; x: number; y: number } | null;
  sets: GallerySet[];
  items: Item[];
  visitor: { name: string; email: string } | null;
  preview: boolean;
  selectionSentAt: string | null;
}

export interface CollectionSummary {
  id: string;
  slug: string;
  name: string;
  clientName: string;
  kind: Kind;
  status: Status;
  eventDate: string | null;
  count: number;
  cover: string | null;
  /** The cover's focus point, in % across and down. */
  coverX: number;
  coverY: number;
  createdAt: string;
  lastViewedAt: string | null;
}

/** One photo or video in the Library: each file once, however many collections use it. */
export interface LibraryEntry {
  item: Item;
  /** YYYY-MM-DD: the earliest shoot date among the collections it's in, else the day it was uploaded. */
  day: string;
  /** Where it is: each collection, and its item and set there. */
  collections: { id: string; name: string; kind: Kind; itemId: string; setId: string }[];
}

export interface LibraryPage {
  entries: LibraryEntry[];
  /** Only on the first page: how many there are in all. */
  total: number | null;
  more: boolean;
}

export interface CollectionDetail {
  id: string;
  slug: string;
  name: string;
  clientName: string;
  clientEmail: string;
  kind: Kind;
  status: Status;
  eventDate: string | null;
  password: string;
  requireEmail: boolean;
  allowDownload: boolean;
  allowFavourites: boolean;
  allowComments: boolean;
  watermark: boolean;
  showFilenames: boolean;
  coverItemId: string | null;
  coverX: number;
  coverY: number;
  message: string;
  expiresAt: string | null;
  sourceId: string | null;
  createdAt: string;
  url: string;
  sets: GallerySet[];
  items: Item[];
  visitors: VisitorSummary[];
}

export interface VisitorSummary {
  id: string;
  name: string;
  email: string;
  visits: number;
  firstSeenAt: string;
  lastSeenAt: string;
  device: string;
  place: string;
  favourites: number;
  downloads: number;
  comments: number;
}

export interface ActivityEvent {
  id: number;
  type: string;
  visitorId: string | null;
  who: string;
  itemId: string | null;
  detail: Record<string, unknown>;
  device: string;
  place: string;
  createdAt: string;
}

export interface EmailRecord {
  id: string;
  to: string;
  subject: string;
  kind: string;
  sentAt: string;
  clickedAt: string | null;
  error: string | null;
}
