// Uploads from the admin page. The browser makes the previews (and their
// watermarked copies) and works out each original's CRC-32; the Worker only
// stores what it's sent. Big originals go up in parts.

import { Hono, type Context } from "hono";
import type { Env } from "./env";
import type { Variant } from "./auth";
import { collectGarbage, ITEM_SELECT, type ItemRow } from "./db";
import { toItem } from "./items";
import { newId, now } from "./util";

type C = Context<{ Bindings: Env }>;

export const uploads = new Hono<{ Bindings: Env }>();

/** Originals up to this size go in one request; bigger ones in parts. */
export const SINGLE_MAX = 32 * 1024 * 1024;
/** R2 wants every part but the last to be the same size. */
export const PART_SIZE = 16 * 1024 * 1024;

const PREVIEWS: Variant[] = ["thumb", "large", "wm-thumb", "wm-large"];

interface AssetRow {
  id: string;
  kind: string;
  filename: string;
  content_type: string;
  size: number;
  status: string;
  upload_id: string | null;
}

async function asset(c: C, uploading: boolean): Promise<AssetRow | Response> {
  const row = await c.env.DB.prepare("SELECT id, kind, filename, content_type, size, status, upload_id FROM assets WHERE id = ?")
    .bind(c.req.param("assetId"))
    .first<AssetRow>();
  if (!row) return c.json({ error: "That upload doesn't exist." }, 404);
  if (uploading && row.status !== "uploading") return c.json({ error: "That upload has already finished." }, 409);
  return row;
}

uploads.post("/uploads", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    filename?: string;
    size?: number;
    contentType?: string;
    kind?: string;
    width?: number;
    height?: number;
    duration?: number | null;
    hasPreview?: boolean;
    previewType?: string;
  };
  const size = Number(body.size);
  if (!Number.isFinite(size) || size < 0) return c.json({ error: "What size is the file?" }, 400);
  const id = newId();
  await c.env.DB.prepare(
    `INSERT INTO assets (id, kind, filename, content_type, size, width, height, duration, has_preview, preview_type, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'uploading', ?)`,
  )
    .bind(
      id,
      body.kind === "video" ? "video" : "image",
      String(body.filename ?? "file").slice(0, 250),
      String(body.contentType || "application/octet-stream").slice(0, 100),
      size,
      Math.round(Number(body.width)) || null,
      Math.round(Number(body.height)) || null,
      Number(body.duration) || null,
      body.hasPreview ? 1 : 0,
      body.previewType ? String(body.previewType).slice(0, 40) : null,
      now(),
    )
    .run();
  return c.json({ assetId: id, multipart: size > SINGLE_MAX, partSize: PART_SIZE });
});

uploads.put("/uploads/:assetId/original", async (c) => {
  const row = await asset(c, true);
  if (row instanceof Response) return row;
  if (!c.req.raw.body) return c.json({ error: "No file was sent." }, 400);
  await c.env.MEDIA.put(`a/${row.id}/original`, c.req.raw.body, { httpMetadata: { contentType: row.content_type } });
  return c.json({ ok: true });
});

uploads.post("/uploads/:assetId/multipart", async (c) => {
  const row = await asset(c, true);
  if (row instanceof Response) return row;
  const upload = await c.env.MEDIA.createMultipartUpload(`a/${row.id}/original`, { httpMetadata: { contentType: row.content_type } });
  await c.env.DB.prepare("UPDATE assets SET upload_id = ? WHERE id = ?").bind(upload.uploadId, row.id).run();
  return c.json({ uploadId: upload.uploadId });
});

uploads.put("/uploads/:assetId/part/:n", async (c) => {
  const row = await asset(c, true);
  if (row instanceof Response) return row;
  const n = Number(c.req.param("n"));
  if (!row.upload_id || !Number.isInteger(n) || n < 1 || n > 10000) return c.json({ error: "Start the upload first." }, 400);
  if (!c.req.raw.body) return c.json({ error: "No data was sent." }, 400);
  const part = await c.env.MEDIA.resumeMultipartUpload(`a/${row.id}/original`, row.upload_id).uploadPart(n, c.req.raw.body);
  return c.json(part);
});

uploads.post("/uploads/:assetId/complete", async (c) => {
  const row = await asset(c, true);
  if (row instanceof Response) return row;
  if (!row.upload_id) return c.json({ error: "Start the upload first." }, 400);
  const body = (await c.req.json().catch(() => ({}))) as { parts?: R2UploadedPart[] };
  const parts = (body.parts ?? []).map((p) => ({ partNumber: Number(p.partNumber), etag: String(p.etag) })).sort((a, b) => a.partNumber - b.partNumber);
  await c.env.MEDIA.resumeMultipartUpload(`a/${row.id}/original`, row.upload_id).complete(parts);
  await c.env.DB.prepare("UPDATE assets SET upload_id = NULL WHERE id = ?").bind(row.id).run();
  return c.json({ ok: true });
});

/** A preview image (also how the admin page remakes watermarked previews). */
uploads.put("/assets/:assetId/preview/:variant", async (c) => {
  const row = await asset(c, false);
  if (row instanceof Response) return row;
  const variant = c.req.param("variant") as Variant;
  if (!PREVIEWS.includes(variant)) return c.json({ error: "Unknown preview." }, 400);
  const type = c.req.header("content-type") ?? "";
  if (!/^image\/(jpeg|webp|png)$/.test(type)) return c.json({ error: "Previews are JPEG, WebP or PNG." }, 400);
  if (!c.req.raw.body) return c.json({ error: "No image was sent." }, 400);
  await c.env.MEDIA.put(`a/${row.id}/${variant}`, c.req.raw.body, { httpMetadata: { contentType: type } });
  return c.json({ ok: true });
});

uploads.post("/uploads/:assetId/finish", async (c) => {
  const row = await asset(c, true);
  if (row instanceof Response) return row;
  const body = (await c.req.json().catch(() => ({}))) as { setId?: string; position?: number; crc32?: number; wmVersion?: number; replaceItemId?: string | null };
  const crc = Number(body.crc32);
  if (!Number.isInteger(crc) || crc < 0 || crc > 0xffffffff) return c.json({ error: "The file's checksum is missing." }, 400);
  const head = await c.env.MEDIA.head(`a/${row.id}/original`);
  if (!head) return c.json({ error: "The file didn't arrive. Try uploading it again." }, 400);
  if (head.size !== row.size) return c.json({ error: `Only part of the file arrived (${head.size} of ${row.size} bytes). Try again.` }, 400);

  let itemId: string;
  let collectionId: string;
  let oldAsset: string | null = null;
  if (body.replaceItemId) {
    const existing = await c.env.DB.prepare("SELECT id, asset_id, collection_id FROM items WHERE id = ?").bind(body.replaceItemId).first<{ id: string; asset_id: string; collection_id: string }>();
    if (!existing) return c.json({ error: "The photo being replaced has gone." }, 404);
    itemId = existing.id;
    collectionId = existing.collection_id;
    oldAsset = existing.asset_id;
  } else {
    const set = await c.env.DB.prepare("SELECT id, collection_id FROM sets WHERE id = ?").bind(String(body.setId)).first<{ id: string; collection_id: string }>();
    if (!set) return c.json({ error: "That set has gone. Pick another and upload again." }, 404);
    itemId = newId();
    collectionId = set.collection_id;
    await c.env.DB.prepare("INSERT INTO items (id, collection_id, set_id, asset_id, position, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(itemId, set.collection_id, set.id, row.id, Number.isFinite(body.position) ? Math.round(body.position!) : Date.now(), now())
      .run();
  }
  await c.env.DB.prepare("UPDATE assets SET status = 'ready', crc32 = ?, wm_version = ?, upload_id = NULL WHERE id = ?")
    .bind(crc, Math.max(0, Math.round(Number(body.wmVersion) || 0)), row.id)
    .run();
  if (oldAsset) {
    await c.env.DB.prepare("UPDATE items SET asset_id = ? WHERE id = ?").bind(row.id, itemId).run();
    c.executionCtx.waitUntil(collectGarbage(c.env, [oldAsset]));
  }
  const item = await c.env.DB.prepare(`${ITEM_SELECT} WHERE i.id = ?`).bind(itemId).first<ItemRow>();
  return c.json({ item: await toItem(c.env, item!, { scope: "admin", watermark: false, admin: true }), collectionId });
});

/** Gives up on an upload (the browser cancelled it). */
uploads.delete("/uploads/:assetId", async (c) => {
  const row = await asset(c, true);
  if (row instanceof Response) return row;
  await c.env.MEDIA.delete(["original", ...PREVIEWS].map((v) => `a/${row.id}/${v}`));
  if (row.upload_id) await c.env.MEDIA.resumeMultipartUpload(`a/${row.id}/original`, row.upload_id).abort().catch(() => {});
  await c.env.DB.prepare("DELETE FROM assets WHERE id = ?").bind(row.id).run();
  return c.json({ ok: true });
});

