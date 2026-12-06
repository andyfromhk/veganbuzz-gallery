// Rows as D1 returns them, and turning them into what the pages get.

import type { CollectionSummary, Kind, Status } from "../src/shared/types";
import type { Env } from "./env";

export interface CollectionRow {
  id: string;
  slug: string;
  name: string;
  client_name: string;
  client_email: string;
  event_date: string | null;
  kind: Kind;
  status: Status;
  password: string;
  require_email: number;
  allow_download: number;
  allow_favourites: number;
  allow_comments: number;
  watermark: number;
  show_filenames: number;
  cover_item_id: string | null;
  cover_x: number;
  cover_y: number;
  message: string;
  expires_at: string | null;
  source_id: string | null;
  access_version: number;
  selection_sent_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SetRow {
  id: string;
  collection_id: string;
  name: string;
  position: number;
}

/** An item joined with its asset. */
export interface ItemRow {
  id: string;
  collection_id: string;
  set_id: string;
  asset_id: string;
  position: number;
  created_at: string;
  kind: "image" | "video";
  filename: string;
  content_type: string;
  size: number;
  crc32: number | null;
  width: number | null;
  height: number | null;
  duration: number | null;
  has_preview: number;
  wm_version: number;
  status: string;
}

export interface VisitorRow {
  id: string;
  collection_id: string;
  email: string;
  name: string;
  email_id: string | null;
  visits: number;
  first_seen_at: string;
  last_seen_at: string;
  device: string;
  place: string;
}

export const ITEM_SELECT = `SELECT i.id, i.collection_id, i.set_id, i.asset_id, i.position, i.created_at,
  a.kind, a.filename, a.content_type, a.size, a.crc32, a.width, a.height, a.duration, a.has_preview, a.wm_version, a.status
  FROM items i JOIN assets a ON a.id = i.asset_id`;

export function getCollection(env: Env, id: string) {
  return env.DB.prepare("SELECT * FROM collections WHERE id = ?").bind(id).first<CollectionRow>();
}

export function getCollectionBySlug(env: Env, slug: string) {
  return env.DB.prepare("SELECT * FROM collections WHERE slug = ?").bind(slug).first<CollectionRow>();
}

export async function getSets(env: Env, collectionId: string) {
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.collection_id, s.name, s.position,
      (SELECT COUNT(*) FROM items i JOIN assets a ON a.id = i.asset_id WHERE i.set_id = s.id AND a.status = 'ready') AS count
     FROM sets s WHERE s.collection_id = ? ORDER BY s.position, s.created_at`,
  )
    .bind(collectionId)
    .all<SetRow & { count: number }>();
  return results;
}

export async function getItems(env: Env, collectionId: string) {
  const { results } = await env.DB.prepare(
    `${ITEM_SELECT} JOIN sets s ON s.id = i.set_id
     WHERE i.collection_id = ? AND a.status = 'ready' ORDER BY s.position, s.created_at, i.position, i.created_at`,
  )
    .bind(collectionId)
    .all<ItemRow>();
  return results;
}

export function isExpired(row: CollectionRow): boolean {
  if (!row.expires_at) return false;
  // The gallery stays open to the end of its last day (in Brisbane, a day ahead of UTC at worst).
  return Date.now() > new Date(`${row.expires_at}T23:59:59+10:00`).getTime();
}

export function summaryOf(row: CollectionRow & { count: number; last_viewed_at: string | null }, cover: string | null): CollectionSummary {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    clientName: row.client_name,
    kind: row.kind,
    status: row.status,
    eventDate: row.event_date,
    count: row.count,
    cover,
    coverX: row.cover_x,
    coverY: row.cover_y,
    createdAt: row.created_at,
    lastViewedAt: row.last_viewed_at,
  };
}

/** Removes stored files for assets no item uses any more. */
export async function collectGarbage(env: Env, assetIds: string[]): Promise<void> {
  const unique = [...new Set(assetIds)];
  for (let i = 0; i < unique.length; i += 50) {
    const chunk = unique.slice(i, i + 50);
    const marks = chunk.map(() => "?").join(",");
    const { results } = await env.DB.prepare(
      `SELECT id, upload_id FROM assets WHERE id IN (${marks}) AND NOT EXISTS (SELECT 1 FROM items WHERE items.asset_id = assets.id)`,
    )
      .bind(...chunk)
      .all<{ id: string; upload_id: string | null }>();
    if (!results.length) continue;
    await deleteAssetFiles(env, results);
    await env.DB.prepare(`DELETE FROM assets WHERE id IN (${results.map(() => "?").join(",")})`)
      .bind(...results.map((r) => r.id))
      .run();
  }
}

export async function deleteAssetFiles(env: Env, assets: { id: string; upload_id: string | null }[]): Promise<void> {
  const keys = assets.flatMap((a) => ["original", "thumb", "large", "wm-thumb", "wm-large"].map((v) => `a/${a.id}/${v}`));
  for (let i = 0; i < keys.length; i += 1000) await env.MEDIA.delete(keys.slice(i, i + 1000));
  for (const a of assets) {
    if (a.upload_id) await env.MEDIA.resumeMultipartUpload(`a/${a.id}/original`, a.upload_id).abort().catch(() => {});
  }
}
