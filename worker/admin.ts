// Your side: /api/admin/...

import { Hono, type Context } from "hono";
import { kindDefaults } from "../src/shared/defaults";
import { RESERVED_SLUGS, slugify } from "../src/shared/slug";
import type { ActivityEvent, CollectionDetail, EmailRecord, Kind, LibraryEntry, LibraryPage, Settings, VisitorSummary, WatermarkSettings, EmailSettings } from "../src/shared/types";
import { endAdminSession, isAdmin, mediaUrl, samePassword, startAdminSession, type Variant } from "./auth";
import { collectGarbage, getCollection, getItems, getSets, ITEM_SELECT, summaryOf, type CollectionRow, type ItemRow } from "./db";
import { serveOriginal, zipResponse } from "./downloads";
import { fillIn, inviteEmail, sendEmail } from "./email";
import type { Env } from "./env";
import { logEvent, tooManyAttempts } from "./events";
import { commentOf } from "./gallery";
import { commentCounts, toItem } from "./items";
import { getSettings, mergeEmail, mergeWatermark, saveSetting } from "./settings";
import { uploads } from "./uploads";
import { clientIp, emailList, newId, now } from "./util";

type C = Context<{ Bindings: Env }>;

export const admin = new Hono<{ Bindings: Env }>();

admin.post("/login", async (c) => {
  const key = `admin:${clientIp(c.req.raw)}`;
  if (await tooManyAttempts(c.env, key, 8, 15, false)) return c.json({ error: "Too many tries. Wait 15 minutes and try again." }, 429);
  const body = (await c.req.json().catch(() => ({}))) as { password?: string };
  if (!c.env.ADMIN_PASSWORD) return c.json({ error: "ADMIN_PASSWORD isn't set on the Worker (run npm run setup)." }, 500);
  if (!(await samePassword(c.env, String(body.password ?? ""), c.env.ADMIN_PASSWORD))) {
    await tooManyAttempts(c.env, key, 8, 15, true);
    return c.json({ error: "That password isn't right." }, 401);
  }
  await startAdminSession(c);
  return c.json({ ok: true });
});

admin.post("/logout", (c) => {
  endAdminSession(c);
  return c.json({ ok: true });
});

admin.use("*", async (c, next) => {
  if (!(await isAdmin(c))) return c.json({ error: "Please log in.", code: "login" }, 401);
  await next();
});

admin.get("/me", (c) => c.json({ ok: true, publicUrl: publicUrl(c) }));

admin.route("/", uploads);

function publicUrl(c: C): string {
  return (c.env.PUBLIC_URL || new URL(c.req.url).origin).replace(/\/$/, "");
}

// ---------- Collections ----------

admin.get("/collections", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT c.*,
      (SELECT COUNT(*) FROM items i JOIN assets a ON a.id = i.asset_id WHERE i.collection_id = c.id AND a.status = 'ready') AS count,
      (SELECT MAX(created_at) FROM events e WHERE e.collection_id = c.id AND e.type = 'view') AS last_viewed_at,
      COALESCE(
        (SELECT i.asset_id FROM items i JOIN assets a ON a.id = i.asset_id WHERE i.id = c.cover_item_id AND a.has_preview = 1),
        (SELECT i.asset_id FROM items i JOIN assets a ON a.id = i.asset_id JOIN sets s ON s.id = i.set_id
          WHERE i.collection_id = c.id AND a.status = 'ready' AND a.has_preview = 1 ORDER BY a.kind = 'video', s.position, i.position LIMIT 1)
      ) AS cover_asset
     FROM collections c ORDER BY COALESCE(c.event_date, substr(c.created_at, 1, 10)) DESC, c.created_at DESC`,
  ).all<CollectionRow & { count: number; last_viewed_at: string | null; cover_asset: string | null }>();
  const collections = await Promise.all(
    results.map(async (r) => summaryOf(r, r.cover_asset ? await mediaUrl(c.env, r.cover_asset, "thumb", "admin") : null)),
  );
  return c.json({ collections });
});

async function uniqueSlug(c: C, wanted: string, exceptId?: string): Promise<string> {
  const base = slugify(wanted) || "gallery";
  for (let n = 1; n < 500; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (RESERVED_SLUGS.has(slug)) continue;
    const taken = await c.env.DB.prepare("SELECT id FROM collections WHERE slug = ?").bind(slug).first<{ id: string }>();
    if (!taken || taken.id === exceptId) return slug;
  }
  return `${base}-${newId(4).toLowerCase()}`;
}

interface NewCollection {
  name?: string;
  clientName?: string;
  clientEmail?: string;
  kind?: Kind;
  eventDate?: string | null;
}

async function createCollection(c: C, body: NewCollection, extra: Partial<Record<string, unknown>> = {}) {
  const name = String(body.name ?? "").trim().slice(0, 120);
  if (!name) throw new HttpError(400, "Give the collection a name.");
  const kind: Kind = body.kind === "delivery" ? "delivery" : "proofing";
  const clientName = String(body.clientName ?? "").trim().slice(0, 120);
  const defaults = kindDefaults(kind);
  const id = newId();
  const time = now();
  const slug = await uniqueSlug(c, name);
  const eventDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.eventDate ?? "")) ? body.eventDate! : null;
  const row = {
    id,
    slug,
    name,
    client_name: clientName,
    client_email: emailList(String(body.clientEmail ?? "")).join(", "),
    event_date: eventDate,
    kind,
    status: "draft",
    password: (extra.password as string | undefined) ?? slugify(clientName || name),
    require_email: 1,
    allow_download: defaults.allowDownload ? 1 : 0,
    allow_favourites: defaults.allowFavourites ? 1 : 0,
    allow_comments: defaults.allowComments ? 1 : 0,
    watermark: defaults.watermark ? 1 : 0,
    source_id: (extra.source_id as string | undefined) ?? null,
    created_at: time,
    updated_at: time,
  };
  const columns = Object.keys(row);
  await c.env.DB.prepare(`INSERT INTO collections (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`)
    .bind(...Object.values(row))
    .run();
  return row;
}

class HttpError extends Error {
  constructor(
    public status: 400 | 404 | 409 | 413,
    message: string,
  ) {
    super(message);
  }
}

admin.onError((error, c) => {
  if (error instanceof HttpError) return c.json({ error: error.message }, error.status);
  console.error(error);
  return c.json({ error: `Something went wrong: ${(error as Error).message}` }, 500);
});

// ---------- Library ----------

const LIBRARY_PAGE = 120;

/** Every photo and video, newest first by shoot date (else upload date): each
 * file once, with the collections it's in. ?q= searches file, collection and
 * client names; ?offset= pages. */
admin.get("/library", async (c) => {
  const offset = Math.max(0, Math.floor(Number(c.req.query("offset")) || 0));
  const q = (c.req.query("q") ?? "").trim().slice(0, 100);
  const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const where = q
    ? `AND (a.filename LIKE ? ESCAPE '\\' OR a.id IN (SELECT i2.asset_id FROM items i2 JOIN collections c2 ON c2.id = i2.collection_id
         WHERE c2.name LIKE ? ESCAPE '\\' OR c2.client_name LIKE ? ESCAPE '\\'))`
    : "";
  const params = q ? [like, like, like] : [];
  const { results } = await c.env.DB.prepare(
    `SELECT MIN(i.id) AS id, '' AS collection_id, '' AS set_id, a.id AS asset_id, 0 AS position, a.created_at,
       a.kind, a.filename, a.content_type, a.size, a.crc32, a.width, a.height, a.duration, a.has_preview, a.wm_version, a.status,
       COALESCE(MIN(c.event_date), substr(a.created_at, 1, 10)) AS day,
       group_concat(c.id || ':' || i.id || ':' || i.set_id) AS places
     FROM assets a JOIN items i ON i.asset_id = a.id JOIN collections c ON c.id = i.collection_id
     WHERE a.status = 'ready' ${where}
     GROUP BY a.id
     ORDER BY day DESC, a.created_at DESC, a.id
     LIMIT ? OFFSET ?`,
  )
    .bind(...params, LIBRARY_PAGE + 1, offset)
    .all<ItemRow & { day: string; places: string }>();
  const more = results.length > LIBRARY_PAGE;
  const rows = results.slice(0, LIBRARY_PAGE);

  const names = new Map(
    (await c.env.DB.prepare("SELECT id, name, kind FROM collections").all<{ id: string; name: string; kind: Kind }>()).results.map((r) => [r.id, r]),
  );
  const entries: LibraryEntry[] = await Promise.all(
    rows.map(async (row) => ({
      item: await toItem(c.env, row, { scope: "admin", watermark: false, admin: true }),
      day: row.day,
      collections: row.places
        .split(",")
        .map((place) => {
          const [id, itemId, setId] = place.split(":");
          const col = names.get(id);
          return col ? { id, name: col.name, kind: col.kind, itemId, setId } : null;
        })
        .filter((x): x is LibraryEntry["collections"][number] => x !== null),
    })),
  );

  let total: number | null = null;
  if (offset === 0) {
    const count = await c.env.DB.prepare(
      `SELECT COUNT(DISTINCT a.id) AS n FROM assets a JOIN items i ON i.asset_id = a.id WHERE a.status = 'ready' ${where}`,
    )
      .bind(...params)
      .first<{ n: number }>();
    total = count?.n ?? 0;
  }
  return c.json({ entries, total, more } satisfies LibraryPage);
});

admin.post("/collections", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as NewCollection;
  const row = await createCollection(c, body);
  const time = now();
  await c.env.DB.batch(
    ["Photos", "Videos"].map((name, position) =>
      c.env.DB.prepare("INSERT INTO sets (id, collection_id, name, position, created_at) VALUES (?, ?, ?, ?, ?)").bind(newId(), row.id, name, position, time),
    ),
  );
  return c.json({ id: row.id });
});

async function loadCollection(c: C): Promise<CollectionRow> {
  const row = await getCollection(c.env, c.req.param("id") ?? "");
  if (!row) throw new HttpError(404, "That collection doesn't exist.");
  return row;
}

admin.get("/collections/:id", async (c) => {
  const row = await loadCollection(c);
  const [sets, rows, comments, favRows, visitors] = await Promise.all([
    getSets(c.env, row.id),
    getItems(c.env, row.id),
    commentCounts(c.env, row.id),
    c.env.DB.prepare(
      `SELECT f.item_id, f.visitor_id, CASE WHEN v.name <> '' THEN v.name WHEN v.email <> '' THEN v.email ELSE 'Guest' END AS who
       FROM favourites f JOIN visitors v ON v.id = f.visitor_id WHERE f.collection_id = ?`,
    )
      .bind(row.id)
      .all<{ item_id: string; visitor_id: string; who: string }>(),
    visitorSummaries(c, row.id),
  ]);
  const favouritedBy = new Map<string, string[]>();
  const visitorFavourites = new Map<string, string[]>();
  for (const f of favRows.results) {
    favouritedBy.set(f.item_id, [...(favouritedBy.get(f.item_id) ?? []), f.visitor_id]);
    visitorFavourites.set(f.visitor_id, [...(visitorFavourites.get(f.visitor_id) ?? []), f.item_id]);
  }
  const items = await Promise.all(rows.map((r) => toItem(c.env, r, { scope: "admin", watermark: false, comments, favouritedBy, admin: true })));
  const detail: CollectionDetail = {
    id: row.id,
    slug: row.slug,
    name: row.name,
    clientName: row.client_name,
    clientEmail: row.client_email,
    kind: row.kind,
    status: row.status,
    eventDate: row.event_date,
    password: row.password,
    requireEmail: Boolean(row.require_email),
    allowDownload: Boolean(row.allow_download),
    allowFavourites: Boolean(row.allow_favourites),
    allowComments: Boolean(row.allow_comments),
    watermark: Boolean(row.watermark),
    showFilenames: Boolean(row.show_filenames),
    coverItemId: row.cover_item_id,
    coverX: row.cover_x,
    coverY: row.cover_y,
    message: row.message,
    expiresAt: row.expires_at,
    sourceId: row.source_id,
    createdAt: row.created_at,
    url: `${publicUrl(c)}/${row.slug}`,
    sets: sets.map((s) => ({ id: s.id, name: s.name, count: s.count })),
    items,
    visitors,
  };
  return c.json(detail);
});

async function visitorSummaries(c: C, collectionId: string): Promise<VisitorSummary[]> {
  const { results } = await c.env.DB.prepare(
    `SELECT v.*,
      (SELECT COUNT(*) FROM favourites f WHERE f.visitor_id = v.id) AS favourites,
      (SELECT COUNT(*) FROM events e WHERE e.visitor_id = v.id AND e.type IN ('download', 'zip')) AS downloads,
      (SELECT COUNT(*) FROM comments m WHERE m.visitor_id = v.id) AS comments
     FROM visitors v WHERE v.collection_id = ? ORDER BY v.last_seen_at DESC`,
  )
    .bind(collectionId)
    .all<{
      id: string;
      name: string;
      email: string;
      visits: number;
      first_seen_at: string;
      last_seen_at: string;
      device: string;
      place: string;
      favourites: number;
      downloads: number;
      comments: number;
    }>();
  return results.map((v) => ({
    id: v.id,
    name: v.name,
    email: v.email,
    visits: v.visits,
    firstSeenAt: v.first_seen_at,
    lastSeenAt: v.last_seen_at,
    device: v.device,
    place: v.place,
    favourites: v.favourites,
    downloads: v.downloads,
    comments: v.comments,
  }));
}

const BOOLEAN_FIELDS: Record<string, string> = {
  requireEmail: "require_email",
  allowDownload: "allow_download",
  allowFavourites: "allow_favourites",
  allowComments: "allow_comments",
  watermark: "watermark",
  showFilenames: "show_filenames",
};

admin.patch("/collections/:id", async (c) => {
  const row = await loadCollection(c);
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const set: Record<string, unknown> = {};
  if (typeof body.name === "string") {
    const name = body.name.trim().slice(0, 120);
    if (!name) throw new HttpError(400, "The collection needs a name.");
    set.name = name;
  }
  if (typeof body.clientName === "string") set.client_name = body.clientName.trim().slice(0, 120);
  if (typeof body.clientEmail === "string") set.client_email = emailList(body.clientEmail).join(", ");
  if (body.eventDate !== undefined) set.event_date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.eventDate)) ? body.eventDate : null;
  if (body.expiresAt !== undefined) set.expires_at = /^\d{4}-\d{2}-\d{2}$/.test(String(body.expiresAt)) ? body.expiresAt : null;
  if (body.kind === "proofing" || body.kind === "delivery") set.kind = body.kind;
  if (body.status === "draft" || body.status === "published") set.status = body.status;
  if (typeof body.message === "string") set.message = body.message.slice(0, 3000);
  if (typeof body.password === "string") {
    const password = body.password.trim().slice(0, 100);
    if (password !== row.password) {
      set.password = password;
      set.access_version = row.access_version + 1;
    }
  }
  if (typeof body.slug === "string") {
    const slug = slugify(body.slug);
    if (!slug || RESERVED_SLUGS.has(slug)) throw new HttpError(400, "That address can't be used. Use letters, numbers and dashes.");
    const taken = await c.env.DB.prepare("SELECT id FROM collections WHERE slug = ? AND id <> ?").bind(slug, row.id).first();
    if (taken) throw new HttpError(409, "Another collection already uses that address.");
    set.slug = slug;
  }
  for (const [key, column] of Object.entries(BOOLEAN_FIELDS)) if (typeof body[key] === "boolean") set[column] = body[key] ? 1 : 0;
  if (body.coverItemId !== undefined) set.cover_item_id = typeof body.coverItemId === "string" ? body.coverItemId : null;
  if (typeof body.coverX === "number") set.cover_x = Math.min(100, Math.max(0, body.coverX));
  if (typeof body.coverY === "number") set.cover_y = Math.min(100, Math.max(0, body.coverY));
  if (Object.keys(set).length) {
    set.updated_at = now();
    await c.env.DB.prepare(`UPDATE collections SET ${Object.keys(set).map((k) => `${k} = ?`).join(", ")} WHERE id = ?`)
      .bind(...Object.values(set), row.id)
      .run();
  }
  return c.json({ ok: true });
});

admin.delete("/collections/:id", async (c) => {
  const row = await loadCollection(c);
  const { results } = await c.env.DB.prepare("SELECT DISTINCT asset_id FROM items WHERE collection_id = ?").bind(row.id).all<{ asset_id: string }>();
  await c.env.DB.prepare("DELETE FROM collections WHERE id = ?").bind(row.id).run();
  c.executionCtx.waitUntil(Promise.all([collectGarbage(c.env, results.map((r) => r.asset_id)), c.env.MEDIA.delete(emailCoverKey(row.id))]));
  return c.json({ ok: true });
});

/** A new collection from some of this one's items: its favourites, or a selection. */
admin.post("/collections/:id/derive", async (c) => {
  const row = await loadCollection(c);
  const body = (await c.req.json().catch(() => ({}))) as { name?: string; kind?: Kind; visitorId?: string | null; itemIds?: string[] };
  let itemIds: string[];
  if (Array.isArray(body.itemIds) && body.itemIds.length) itemIds = body.itemIds.map(String);
  else {
    const { results } = body.visitorId
      ? await c.env.DB.prepare("SELECT DISTINCT item_id FROM favourites WHERE collection_id = ? AND visitor_id = ?").bind(row.id, body.visitorId).all<{ item_id: string }>()
      : await c.env.DB.prepare("SELECT DISTINCT item_id FROM favourites WHERE collection_id = ?").bind(row.id).all<{ item_id: string }>();
    itemIds = results.map((r) => r.item_id);
  }
  const wanted = new Set(itemIds);
  const rows = (await getItems(c.env, row.id)).filter((r) => wanted.has(r.id));
  if (!rows.length) throw new HttpError(400, "There are no favourites to copy yet.");
  const kind: Kind = body.kind === "proofing" ? "proofing" : "delivery";
  const created = await createCollection(
    c,
    { name: body.name || `${row.name} - Final`, clientName: row.client_name, clientEmail: row.client_email, kind, eventDate: row.event_date },
    { password: row.password, source_id: row.id },
  );
  const sets = await getSets(c.env, row.id);
  const time = now();
  const setIds = new Map<string, string>();
  const statements: D1PreparedStatement[] = [];
  for (const s of sets) {
    if (!rows.some((r) => r.set_id === s.id)) continue;
    const id = newId();
    setIds.set(s.id, id);
    statements.push(
      c.env.DB.prepare("INSERT INTO sets (id, collection_id, name, position, created_at) VALUES (?, ?, ?, ?, ?)").bind(id, created.id, s.name, s.position, time),
    );
  }
  rows.forEach((r, i) => {
    statements.push(
      c.env.DB.prepare("INSERT INTO items (id, collection_id, set_id, asset_id, position, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(
        newId(),
        created.id,
        setIds.get(r.set_id)!,
        r.asset_id,
        i,
        time,
      ),
    );
  });
  for (let i = 0; i < statements.length; i += 100) await c.env.DB.batch(statements.slice(i, i + 100));
  return c.json({ id: created.id, count: rows.length });
});

// ---------- Sets ----------

admin.post("/collections/:id/sets", async (c) => {
  const row = await loadCollection(c);
  const body = (await c.req.json().catch(() => ({}))) as { name?: string };
  const name = String(body.name ?? "").trim().slice(0, 60) || "New set";
  const last = await c.env.DB.prepare("SELECT COALESCE(MAX(position), -1) AS p FROM sets WHERE collection_id = ?").bind(row.id).first<{ p: number }>();
  const id = newId();
  await c.env.DB.prepare("INSERT INTO sets (id, collection_id, name, position, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(id, row.id, name, (last?.p ?? -1) + 1, now())
    .run();
  return c.json({ set: { id, name, count: 0 } });
});

admin.put("/collections/:id/sets/order", async (c) => {
  const row = await loadCollection(c);
  const body = (await c.req.json().catch(() => ({}))) as { ids?: string[] };
  const ids = (body.ids ?? []).map(String);
  if (ids.length) await c.env.DB.batch(ids.map((id, i) => c.env.DB.prepare("UPDATE sets SET position = ? WHERE id = ? AND collection_id = ?").bind(i, id, row.id)));
  return c.json({ ok: true });
});

admin.patch("/sets/:setId", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { name?: string };
  const name = String(body.name ?? "").trim().slice(0, 60);
  if (!name) throw new HttpError(400, "Give the set a name.");
  await c.env.DB.prepare("UPDATE sets SET name = ? WHERE id = ?").bind(name, c.req.param("setId")).run();
  return c.json({ ok: true });
});

admin.delete("/sets/:setId", async (c) => {
  const set = await c.env.DB.prepare("SELECT id, collection_id FROM sets WHERE id = ?").bind(c.req.param("setId")).first<{ id: string; collection_id: string }>();
  if (!set) throw new HttpError(404, "That set doesn't exist.");
  const count = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM sets WHERE collection_id = ?").bind(set.collection_id).first<{ n: number }>();
  if ((count?.n ?? 0) <= 1) throw new HttpError(400, "A collection needs at least one set.");
  const { results } = await c.env.DB.prepare("SELECT asset_id FROM items WHERE set_id = ?").bind(set.id).all<{ asset_id: string }>();
  await c.env.DB.prepare("DELETE FROM sets WHERE id = ?").bind(set.id).run();
  await clearMissingCover(c, set.collection_id);
  c.executionCtx.waitUntil(collectGarbage(c.env, results.map((r) => r.asset_id)));
  return c.json({ ok: true });
});

// ---------- Items ----------

admin.put("/sets/:setId/order", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { ids?: string[] };
  const ids = (body.ids ?? []).map(String);
  const setId = c.req.param("setId");
  for (let i = 0; i < ids.length; i += 100) {
    await c.env.DB.batch(ids.slice(i, i + 100).map((id, j) => c.env.DB.prepare("UPDATE items SET position = ? WHERE id = ? AND set_id = ?").bind(i + j, id, setId)));
  }
  return c.json({ ok: true });
});

admin.post("/items/move", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { ids?: string[]; setId?: string };
  const set = await c.env.DB.prepare("SELECT id, collection_id FROM sets WHERE id = ?").bind(String(body.setId)).first<{ id: string; collection_id: string }>();
  if (!set) throw new HttpError(404, "That set doesn't exist.");
  const ids = (body.ids ?? []).map(String);
  const base = Date.now();
  for (let i = 0; i < ids.length; i += 100) {
    await c.env.DB.batch(
      ids.slice(i, i + 100).map((id, j) =>
        c.env.DB.prepare("UPDATE items SET set_id = ?, position = ? WHERE id = ? AND collection_id = ?").bind(set.id, base + i + j, id, set.collection_id),
      ),
    );
  }
  return c.json({ ok: true });
});

admin.post("/items/delete", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { ids?: string[] };
  const ids = (body.ids ?? []).map(String);
  const assets: string[] = [];
  const collections = new Set<string>();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const marks = chunk.map(() => "?").join(",");
    const { results } = await c.env.DB.prepare(`SELECT asset_id, collection_id FROM items WHERE id IN (${marks})`).bind(...chunk).all<{ asset_id: string; collection_id: string }>();
    results.forEach((r) => {
      assets.push(r.asset_id);
      collections.add(r.collection_id);
    });
    await c.env.DB.prepare(`DELETE FROM items WHERE id IN (${marks})`).bind(...chunk).run();
  }
  for (const id of collections) await clearMissingCover(c, id);
  c.executionCtx.waitUntil(collectGarbage(c.env, assets));
  return c.json({ ok: true });
});

async function clearMissingCover(c: C, collectionId: string) {
  await c.env.DB.prepare(
    "UPDATE collections SET cover_item_id = NULL WHERE id = ? AND cover_item_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM items WHERE id = collections.cover_item_id)",
  )
    .bind(collectionId)
    .run();
}

async function loadItem(c: C): Promise<ItemRow> {
  const item = await c.env.DB.prepare(`${ITEM_SELECT} WHERE i.id = ?`).bind(c.req.param("itemId")).first<ItemRow>();
  if (!item) throw new HttpError(404, "That item doesn't exist.");
  return item;
}

admin.get("/items/:itemId/download", async (c) => serveOriginal(c, await loadItem(c)));

admin.get("/items/:itemId/comments", async (c) => {
  const item = await loadItem(c);
  const { results } = await c.env.DB.prepare("SELECT * FROM comments WHERE item_id = ? ORDER BY created_at").bind(item.id).all<Parameters<typeof commentOf>[0]>();
  return c.json({ comments: results.map((r) => commentOf(r, null)) });
});

admin.post("/items/:itemId/comments", async (c) => {
  const item = await loadItem(c);
  const body = (await c.req.json().catch(() => ({}))) as { body?: string };
  const text = String(body.body ?? "").trim().slice(0, 2000);
  if (!text) throw new HttpError(400, "Write a reply first.");
  const row = { id: newId(), collection_id: item.collection_id, item_id: item.id, visitor_id: null, author: "VeganBuzz", from_admin: 1, body: text, created_at: now() };
  await c.env.DB.prepare(
    "INSERT INTO comments (id, collection_id, item_id, visitor_id, author, from_admin, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(row.id, row.collection_id, row.item_id, null, row.author, 1, row.body, row.created_at)
    .run();
  return c.json({ comment: commentOf(row, null) });
});

admin.delete("/comments/:commentId", async (c) => {
  await c.env.DB.prepare("DELETE FROM comments WHERE id = ?").bind(c.req.param("commentId")).run();
  return c.json({ ok: true });
});

admin.get("/collections/:id/zip", async (c) => {
  const row = await loadCollection(c);
  const setId = c.req.query("set") || null;
  const favourites = c.req.query("favourites");
  let rows = await getItems(c.env, row.id);
  const sets = await getSets(c.env, row.id);
  if (setId) rows = rows.filter((r) => r.set_id === setId);
  if (favourites) {
    const { results } =
      favourites === "all"
        ? await c.env.DB.prepare("SELECT DISTINCT item_id FROM favourites WHERE collection_id = ?").bind(row.id).all<{ item_id: string }>()
        : await c.env.DB.prepare("SELECT item_id FROM favourites WHERE visitor_id = ?").bind(favourites).all<{ item_id: string }>();
    const ids = new Set(results.map((r) => r.item_id));
    rows = rows.filter((r) => ids.has(r.id));
  }
  if (!rows.length) throw new HttpError(404, "There's nothing to download here.");
  const label = favourites ? "Favourites" : setId ? (sets.find((s) => s.id === setId)?.name ?? "") : "";
  return zipResponse(c, row.name + (label ? ` - ${label}` : ""), rows, sets);
});

// ---------- Activity ----------

admin.get("/collections/:id/activity", async (c) => {
  const row = await loadCollection(c);
  const before = Number(c.req.query("before")) || Number.MAX_SAFE_INTEGER;
  const [events, emails, totals] = await Promise.all([
    c.env.DB.prepare(
      `SELECT e.*, v.name AS v_name, v.email AS v_email FROM events e LEFT JOIN visitors v ON v.id = e.visitor_id
       WHERE e.collection_id = ? AND e.id < ? ORDER BY e.id DESC LIMIT 200`,
    )
      .bind(row.id, before)
      .all<{ id: number; type: string; visitor_id: string | null; item_id: string | null; detail: string; device: string; place: string; created_at: string; v_name: string | null; v_email: string | null }>(),
    c.env.DB.prepare("SELECT * FROM emails WHERE collection_id = ? ORDER BY sent_at DESC").bind(row.id).all<{
      id: string;
      to_email: string;
      subject: string;
      kind: string;
      sent_at: string;
      clicked_at: string | null;
      error: string | null;
    }>(),
    c.env.DB.prepare(
      `SELECT
        (SELECT COUNT(*) FROM events WHERE collection_id = ?1 AND type = 'view') AS views,
        (SELECT COUNT(*) FROM visitors WHERE collection_id = ?1) AS visitors,
        (SELECT COUNT(*) FROM events WHERE collection_id = ?1 AND type IN ('download', 'zip')) AS downloads,
        (SELECT COUNT(*) FROM favourites WHERE collection_id = ?1) AS favourites,
        (SELECT COUNT(*) FROM comments WHERE collection_id = ?1 AND from_admin = 0) AS comments`,
    )
      .bind(row.id)
      .first<Record<string, number>>(),
  ]);
  const list: ActivityEvent[] = events.results.map((e) => ({
    id: e.id,
    type: e.type,
    visitorId: e.visitor_id,
    who: e.v_name || e.v_email || (e.visitor_id ? "Guest" : "VeganBuzz"),
    itemId: e.item_id,
    detail: safeJson(e.detail),
    device: e.device,
    place: e.place,
    createdAt: e.created_at,
  }));
  const emailList: EmailRecord[] = emails.results.map((m) => ({
    id: m.id,
    to: m.to_email,
    subject: m.subject,
    kind: m.kind,
    sentAt: m.sent_at,
    clickedAt: m.clicked_at,
    error: m.error,
  }));
  return c.json({ events: list, more: events.results.length === 200, emails: emailList, totals, visitors: await visitorSummaries(c, row.id) });
});

function safeJson(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

// ---------- Email ----------

// ---------- The email's cover photo ----------
// Previews are WebP, which Outlook on Windows can't show. So before sending,
// the admin page makes a JPEG of the cover (cropped at its focus point,
// watermarked when the collection is) and stores it here. Its key says which
// photo, focus and watermark it was made from; a stale one isn't used.

const emailCoverKey = (collectionId: string) => `c/${collectionId}/email-cover.jpg`;

function emailCoverItem(rows: ItemRow[], row: CollectionRow): ItemRow | undefined {
  return rows.find((r) => r.id === row.cover_item_id && r.has_preview) ?? rows.find((r) => r.has_preview && r.kind === "image");
}

function emailCoverStamp(cover: ItemRow, row: CollectionRow, settings: Settings): string {
  return `${cover.asset_id}|${row.cover_x}|${row.cover_y}|${row.watermark ? settings.watermark.version : 0}`;
}

async function emailCoverUrl(c: C, row: CollectionRow, settings: Settings, base: string, days: number): Promise<string | null> {
  const cover = emailCoverItem(await getItems(c.env, row.id), row);
  if (!cover) return null;
  const jpeg = await c.env.MEDIA.head(emailCoverKey(row.id));
  if (jpeg?.customMetadata?.stamp === emailCoverStamp(cover, row, settings)) {
    return base + (await mediaUrl(c.env, "cover", row.id as Variant, "email", Math.floor(jpeg.uploaded.getTime() / 1000), days));
  }
  // No JPEG yet: the WebP preview, which most email apps show.
  const variant = row.watermark ? (cover.wm_version > 0 ? "wm-large" : null) : "large";
  return variant ? base + (await mediaUrl(c.env, cover.asset_id, variant, "email", cover.wm_version, days)) : null;
}

admin.put("/collections/:id/email-cover", async (c) => {
  const row = await loadCollection(c);
  const stamp = c.req.query("stamp") ?? "";
  if (c.req.header("content-type") !== "image/jpeg") throw new HttpError(400, "The email cover is a JPEG.");
  if (Number(c.req.header("content-length") ?? 0) > 4_000_000) throw new HttpError(413, "The email cover is too big.");
  if (!stamp || stamp.length > 200 || !c.req.raw.body) throw new HttpError(400, "No cover was sent.");
  await c.env.MEDIA.put(emailCoverKey(row.id), c.req.raw.body, { httpMetadata: { contentType: "image/jpeg" }, customMetadata: { stamp } });
  return c.json({ ok: true });
});

admin.post("/collections/:id/email", async (c) => {
  const row = await loadCollection(c);
  const body = (await c.req.json().catch(() => ({}))) as { to?: string; subject?: string; message?: string; test?: boolean; publish?: boolean };
  const settings = await getSettings(c.env);
  const to = body.test ? emailList(settings.email.notifyEmail) : emailList(String(body.to ?? ""));
  if (!to.length) throw new HttpError(400, body.test ? "Add your own email in Settings first (notifications)." : "Add at least one email address.");
  const base = publicUrl(c);
  const values = { client: row.client_name || "there", collection: row.name, link: `${base}/${row.slug}`, password: row.password };
  const subject = fillIn(String(body.subject ?? "").trim() || (row.kind === "proofing" ? settings.email.proofingSubject : settings.email.deliverySubject), values).slice(0, 200);
  const message = fillIn(String(body.message ?? "") || (row.kind === "proofing" ? settings.email.proofingMessage : settings.email.deliveryMessage), values);

  const coverUrl = await emailCoverUrl(c, row, settings, base, 120);

  if (body.publish !== false && !body.test && row.status !== "published") {
    await c.env.DB.prepare("UPDATE collections SET status = 'published', updated_at = ? WHERE id = ?").bind(now(), row.id).run();
  }

  const results: { to: string; ok: boolean; error?: string }[] = [];
  for (const address of to) {
    const id = newId(16);
    const link = body.test ? values.link : `${values.link}?t=${id}`;
    const mail = inviteEmail(base, {
      collection: row.name,
      eventDate: row.event_date,
      message: fillIn(message, { ...values, link }),
      signature: settings.email.signature,
      link,
      password: row.password,
      coverUrl,
      kind: row.kind,
    });
    const sent = await sendEmail(c.env, settings.email, { to: address, subject: body.test ? `[Test] ${subject}` : subject, ...mail });
    if (!body.test) {
      await c.env.DB.prepare("INSERT INTO emails (id, collection_id, to_email, subject, kind, sent_at, message_id, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(id, row.id, address, subject, row.kind, now(), sent.messageId ?? null, sent.error ?? null)
        .run();
      if (sent.ok) await logEvent(c.env, c.req.raw, { collectionId: row.id, visitorId: null, type: "email", detail: { to: address } });
    }
    results.push({ to: address, ok: sent.ok, error: sent.error });
  }
  if (!body.test && !row.client_email) {
    await c.env.DB.prepare("UPDATE collections SET client_email = ? WHERE id = ?").bind(to.join(", "), row.id).run();
  }
  return c.json({ results, subject, message });
});

/** The email as it will look, before sending. */
admin.post("/collections/:id/email/preview", async (c) => {
  const row = await loadCollection(c);
  const body = (await c.req.json().catch(() => ({}))) as { subject?: string; message?: string };
  const settings = await getSettings(c.env);
  const base = publicUrl(c);
  const values = { client: row.client_name || "there", collection: row.name, link: `${base}/${row.slug}`, password: row.password };
  const message = fillIn(String(body.message ?? "") || (row.kind === "proofing" ? settings.email.proofingMessage : settings.email.deliveryMessage), values);
  // The preview frame is sandboxed and sends no login cookie: "email" links need none.
  const coverUrl = await emailCoverUrl(c, row, settings, new URL(c.req.url).origin, 1);
  const mail = inviteEmail(base, { collection: row.name, eventDate: row.event_date, message, signature: settings.email.signature, link: values.link, password: row.password, coverUrl, kind: row.kind });
  return c.json({
    html: mail.html,
    subject: fillIn(String(body.subject ?? "").trim() || (row.kind === "proofing" ? settings.email.proofingSubject : settings.email.deliverySubject), values),
    message,
  });
});

// ---------- Settings ----------

admin.get("/settings", async (c) => c.json(await getSettings(c.env)));

admin.put("/settings", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { watermark?: Partial<WatermarkSettings>; email?: Partial<EmailSettings> };
  const settings = await getSettings(c.env);
  if (body.watermark) {
    const { logo: _ignored, ...change } = body.watermark;
    settings.watermark = mergeWatermark(settings.watermark, change);
    await saveSetting(c.env, "watermark", settings.watermark);
  }
  if (body.email) {
    settings.email = mergeEmail(settings.email, body.email);
    await saveSetting(c.env, "email", settings.email);
  }
  return c.json(settings);
});

admin.put("/settings/logo", async (c) => {
  const type = c.req.header("content-type") ?? "";
  if (!/^image\/(png|webp|svg\+xml|jpeg)$/.test(type)) throw new HttpError(400, "Use a PNG (with a see-through background), SVG, WebP or JPEG.");
  const body = await c.req.arrayBuffer();
  if (body.byteLength > 5_000_000) throw new HttpError(400, "That logo is over 5 MB. Use a smaller file.");
  const key = `logo-${newId(8)}`;
  await c.env.MEDIA.put(`brand/${key}`, body, { httpMetadata: { contentType: type } });
  const settings = await getSettings(c.env);
  const old = settings.watermark.logo;
  settings.watermark = mergeWatermark(settings.watermark, { logo: key });
  await saveSetting(c.env, "watermark", settings.watermark);
  if (old) c.executionCtx.waitUntil(c.env.MEDIA.delete(`brand/${old}`));
  return c.json(settings);
});

admin.delete("/settings/logo", async (c) => {
  const settings = await getSettings(c.env);
  const old = settings.watermark.logo;
  settings.watermark = mergeWatermark(settings.watermark, { logo: null });
  await saveSetting(c.env, "watermark", settings.watermark);
  if (old) c.executionCtx.waitUntil(c.env.MEDIA.delete(`brand/${old}`));
  return c.json(settings);
});

// ---------- Watermarks ----------

/** Assets whose watermarked previews are missing or from older settings:
 * those in collections showing the watermark first. */
admin.get("/watermark/pending", async (c) => {
  const settings = await getSettings(c.env);
  const version = settings.watermark.version;
  const [list, total] = await Promise.all([
    c.env.DB.prepare(
      `SELECT a.id, a.kind,
        EXISTS (SELECT 1 FROM items i JOIN collections c ON c.id = i.collection_id WHERE i.asset_id = a.id AND c.watermark = 1) AS shown
       FROM assets a WHERE a.status = 'ready' AND a.has_preview = 1 AND a.wm_version <> ?
       ORDER BY shown DESC, a.created_at DESC LIMIT 40`,
    )
      .bind(version)
      .all<{ id: string; kind: string; shown: number }>(),
    c.env.DB.prepare("SELECT COUNT(*) AS n FROM assets WHERE status = 'ready' AND has_preview = 1 AND wm_version <> ?").bind(version).first<{ n: number }>(),
  ]);
  const assets = await Promise.all(list.results.map(async (a) => ({ id: a.id, kind: a.kind, large: await mediaUrl(c.env, a.id, "large", "admin") })));
  return c.json({ version, total: total?.n ?? 0, assets });
});

admin.post("/assets/:assetId/watermarked", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { version?: number };
  const version = Number(body.version);
  if (!Number.isInteger(version) || version < 1) throw new HttpError(400, "Which watermark version?");
  await c.env.DB.prepare("UPDATE assets SET wm_version = ? WHERE id = ?").bind(version, c.req.param("assetId")).run();
  return c.json({ ok: true });
});

