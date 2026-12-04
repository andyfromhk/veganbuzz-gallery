// Turning item rows into what the pages show, with signed media links.

import type { Item } from "../src/shared/types";
import { mediaUrl } from "./auth";
import type { ItemRow } from "./db";
import type { Env } from "./env";

export interface ItemOptions {
  /** Whose cookie opens the links: a collection id, or "admin". */
  scope: string;
  /** Serve the watermarked previews. */
  watermark: boolean;
  favourites?: Set<string>;
  comments?: Map<string, number>;
  favouritedBy?: Map<string, string[]>;
  admin?: boolean;
  showFilenames?: boolean;
}

export async function toItem(env: Env, row: ItemRow, o: ItemOptions): Promise<Item> {
  let thumb: string | null = null;
  let large: string | null = null;
  if (row.has_preview) {
    if (o.watermark) {
      if (row.wm_version > 0) {
        [thumb, large] = await Promise.all([
          mediaUrl(env, row.asset_id, "wm-thumb", o.scope, row.wm_version),
          mediaUrl(env, row.asset_id, "wm-large", o.scope, row.wm_version),
        ]);
      }
    } else {
      [thumb, large] = await Promise.all([mediaUrl(env, row.asset_id, "thumb", o.scope), mediaUrl(env, row.asset_id, "large", o.scope)]);
    }
  }
  const item: Item = {
    id: row.id,
    setId: row.set_id,
    assetId: row.asset_id,
    kind: row.kind,
    filename: o.admin || o.showFilenames ? row.filename : "",
    width: row.width || 3,
    height: row.height || 2,
    duration: row.duration,
    size: row.size,
    thumb,
    large,
    video: row.kind === "video" ? await mediaUrl(env, row.asset_id, "video", o.scope) : null,
    favourite: o.favourites?.has(row.id) ?? false,
    comments: o.comments?.get(row.id) ?? 0,
  };
  if (o.admin) {
    item.favouritedBy = o.favouritedBy?.get(row.id) ?? [];
    item.wmVersion = row.wm_version;
    item.hasPreview = Boolean(row.has_preview);
    item.createdAt = row.created_at;
  }
  return item;
}

export async function commentCounts(env: Env, collectionId: string): Promise<Map<string, number>> {
  const { results } = await env.DB.prepare("SELECT item_id, COUNT(*) AS n FROM comments WHERE collection_id = ? GROUP BY item_id")
    .bind(collectionId)
    .all<{ item_id: string; n: number }>();
  return new Map(results.map((r) => [r.item_id, r.n]));
}
