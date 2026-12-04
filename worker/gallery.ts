// The client's side: /api/g/:slug/...

import { Hono, type Context } from "hono";
import type { Comment, GalleryContent, GalleryInfo } from "../src/shared/types";
import { grantAccess, isAdmin, readAccess, samePassword } from "./auth";
import { getCollectionBySlug, getItems, getSets, isExpired, ITEM_SELECT, type CollectionRow, type ItemRow, type VisitorRow } from "./db";
import { noteEmail, sendEmail } from "./email";
import type { Env } from "./env";
import { logEvent, tooManyAttempts } from "./events";
import { commentCounts, toItem } from "./items";
import { getSettings } from "./settings";
import { clientIp, deviceOf, isEmail, newId, now, placeOf } from "./util";
import { serveOriginal, zipResponse } from "./downloads";

type C = Context<{ Bindings: Env }>;

export const gallery = new Hono<{ Bindings: Env }>();

interface Who {
  row: CollectionRow;
  admin: boolean;
  visitor: VisitorRow | null;
}

/** The collection, and whether this browser is let in (and as whom). */
async function who(c: C): Promise<Who | null> {
  const row = await getCollectionBySlug(c.env, c.req.param("slug") ?? "");
  if (!row) return null;
  const admin = c.req.header("x-view-as") !== "client" && (await isAdmin(c));
  let visitor: VisitorRow | null = null;
  const access = await readAccess(c, row.id);
  if (access && access.a === row.access_version) {
    visitor = await c.env.DB.prepare("SELECT * FROM visitors WHERE id = ? AND collection_id = ?").bind(access.v, row.id).first<VisitorRow>();
  }
  return { row, admin, visitor };
}

function unavailable(row: CollectionRow): GalleryInfo["unavailable"] {
  if (row.status !== "published") return "draft";
  if (isExpired(row)) return "expired";
  return null;
}

/** Let in, and the gallery is open to them. */
async function allowed(c: C): Promise<Who | Response> {
  const w = await who(c);
  if (!w) return c.json({ error: "This gallery doesn't exist." }, 404);
  if (w.admin) return w;
  if (unavailable(w.row)) return c.json({ error: "This gallery isn't available." }, 403);
  if (!w.visitor) return c.json({ error: "Please enter the gallery first.", code: "locked" }, 401);
  return w;
}

gallery.get("/:slug", async (c) => {
  const w = await who(c);
  if (!w) return c.json({ error: "This gallery doesn't exist." }, 404);
  const { row } = w;
  let invitedEmail: string | null = null;
  const t = c.req.query("t");
  if (t) {
    const email = await c.env.DB.prepare("SELECT to_email FROM emails WHERE id = ? AND collection_id = ?").bind(t, row.id).first<{ to_email: string }>();
    invitedEmail = email?.to_email ?? null;
  }
  const info: GalleryInfo = {
    name: row.name,
    clientName: row.client_name,
    eventDate: row.event_date,
    kind: row.kind,
    needsPassword: Boolean(row.password),
    needsEmail: Boolean(row.require_email),
    allowed: w.admin || Boolean(w.visitor),
    unavailable: w.admin ? null : unavailable(row),
    preview: w.admin,
    invitedEmail,
  };
  return c.json(info);
});

gallery.post("/:slug/access", async (c) => {
  const w = await who(c);
  if (!w) return c.json({ error: "This gallery doesn't exist." }, 404);
  const { row } = w;
  if (unavailable(row)) return c.json({ error: "This gallery isn't available." }, 403);
  const body = (await c.req.json().catch(() => ({}))) as { password?: string; email?: string; name?: string; t?: string };
  const key = `pw:${clientIp(c.req.raw)}:${row.id}`;

  if (row.password) {
    if (await tooManyAttempts(c.env, key, 10, 15, false)) {
      return c.json({ error: "Too many tries. Please wait 15 minutes, or contact VeganBuzz for help." }, 429);
    }
    const given = String(body.password ?? "").trim().toLowerCase();
    if (!(await samePassword(c.env, given, row.password.trim().toLowerCase()))) {
      await tooManyAttempts(c.env, key, 10, 15, true);
      return c.json({ error: "That password isn't right. Check the email we sent you.", field: "password" }, 400);
    }
  }

  const email = String(body.email ?? "").trim().toLowerCase().slice(0, 200);
  const name = String(body.name ?? "").trim().slice(0, 100);
  if (row.require_email && !isEmail(email)) return c.json({ error: "Please enter your email address.", field: "email" }, 400);
  if (email && !isEmail(email)) return c.json({ error: "That email address doesn't look right.", field: "email" }, 400);

  const time = now();
  const device = deviceOf(c.req.header("user-agent"));
  const place = placeOf(c.req.raw);
  let visitor: VisitorRow | null = null;
  if (email) {
    visitor = await c.env.DB.prepare("SELECT * FROM visitors WHERE collection_id = ? AND email = ?").bind(row.id, email).first<VisitorRow>();
  } else if (w.visitor && !w.visitor.email) {
    visitor = w.visitor;
  }
  let emailId: string | null = null;
  if (body.t) {
    const sent = await c.env.DB.prepare("SELECT id FROM emails WHERE id = ? AND collection_id = ?").bind(body.t, row.id).first<{ id: string }>();
    if (sent) {
      emailId = sent.id;
      await c.env.DB.prepare("UPDATE emails SET clicked_at = COALESCE(clicked_at, ?) WHERE id = ?").bind(time, sent.id).run();
    }
  }
  if (visitor) {
    await c.env.DB.prepare(
      "UPDATE visitors SET visits = visits + 1, last_seen_at = ?, device = ?, place = ?, name = CASE WHEN ? <> '' THEN ? ELSE name END, email_id = COALESCE(email_id, ?) WHERE id = ?",
    )
      .bind(time, device, place, name, name, emailId, visitor.id)
      .run();
  } else {
    const id = newId();
    await c.env.DB.prepare(
      "INSERT INTO visitors (id, collection_id, email, name, email_id, visits, first_seen_at, last_seen_at, device, place) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)",
    )
      .bind(id, row.id, email, name, emailId, time, time, device, place)
      .run();
    visitor = { id } as VisitorRow;
  }
  await logEvent(c.env, c.req.raw, { collectionId: row.id, visitorId: visitor.id, type: "view", detail: emailId ? { fromEmail: true } : {} });
  await grantAccess(c, row.id, visitor.id, row.access_version);
  return c.json({ ok: true });
});

gallery.get("/:slug/content", async (c) => {
  const w = await allowed(c);
  if (w instanceof Response) return w;
  const { row, visitor, admin } = w;
  const settings = await getSettings(c.env);
  const [sets, rows, comments] = await Promise.all([getSets(c.env, row.id), getItems(c.env, row.id), commentCounts(c.env, row.id)]);
  let favourites = new Set<string>();
  if (visitor) {
    const { results } = await c.env.DB.prepare("SELECT item_id FROM favourites WHERE visitor_id = ?").bind(visitor.id).all<{ item_id: string }>();
    favourites = new Set(results.map((r) => r.item_id));
    // A new visit when they come back after half an hour away.
    const last = new Date(visitor.last_seen_at).getTime();
    if (Date.now() - last > 30 * 60_000) {
      await c.env.DB.prepare("UPDATE visitors SET visits = visits + 1, last_seen_at = ?, device = ?, place = ? WHERE id = ?")
        .bind(now(), deviceOf(c.req.header("user-agent")), placeOf(c.req.raw), visitor.id)
        .run();
      await logEvent(c.env, c.req.raw, { collectionId: row.id, visitorId: visitor.id, type: "view" });
    } else if (Date.now() - last > 5 * 60_000) {
      await c.env.DB.prepare("UPDATE visitors SET last_seen_at = ? WHERE id = ?").bind(now(), visitor.id).run();
    }
  }
  const watermark = Boolean(row.watermark);
  const options = { scope: row.id, watermark, favourites, comments, showFilenames: Boolean(row.show_filenames) };
  const items = await Promise.all(rows.map((r) => toItem(c.env, r, options)));
  const coverRow = rows.find((r) => r.id === row.cover_item_id && r.has_preview) ?? rows.find((r) => r.has_preview && r.kind === "image") ?? rows.find((r) => r.has_preview);
  const coverItem = coverRow ? items.find((i) => i.id === coverRow.id) : null;
  const content: GalleryContent = {
    name: row.name,
    clientName: row.client_name,
    eventDate: row.event_date,
    kind: row.kind,
    message: row.message,
    features: {
      download: Boolean(row.allow_download),
      favourites: Boolean(row.allow_favourites),
      comments: Boolean(row.allow_comments),
      filenames: Boolean(row.show_filenames),
      watermark,
    },
    watermark: watermark ? settings.watermark : null,
    cover: coverItem ? { large: coverItem.large, thumb: coverItem.thumb, x: row.cover_x, y: row.cover_y } : null,
    sets: sets.filter((s) => s.count > 0).map((s) => ({ id: s.id, name: s.name, count: s.count })),
    items,
    visitor: visitor ? { name: visitor.name, email: visitor.email } : null,
    preview: admin,
    selectionSentAt: row.selection_sent_at,
  };
  return c.json(content);
});

/** The item, if it belongs to this collection. */
async function itemIn(c: C, collectionId: string): Promise<ItemRow | null> {
  return c.env.DB.prepare(`${ITEM_SELECT} WHERE i.id = ? AND i.collection_id = ? AND a.status = 'ready'`)
    .bind(c.req.param("itemId"), collectionId)
    .first<ItemRow>();
}

gallery.put("/:slug/favourites/:itemId", async (c) => favourite(c, true));
gallery.delete("/:slug/favourites/:itemId", async (c) => favourite(c, false));

async function favourite(c: C, on: boolean) {
  const w = await allowed(c);
  if (w instanceof Response) return w;
  if (!w.row.allow_favourites) return c.json({ error: "Favourites are turned off for this gallery." }, 403);
  if (!w.visitor) return c.json({ error: "You're previewing: favourites are for your clients." }, 400);
  const item = await itemIn(c, w.row.id);
  if (!item) return c.json({ error: "That photo isn't in this gallery." }, 404);
  const result = on
    ? await c.env.DB.prepare("INSERT OR IGNORE INTO favourites (visitor_id, item_id, collection_id, created_at) VALUES (?, ?, ?, ?)")
        .bind(w.visitor.id, item.id, w.row.id, now())
        .run()
    : await c.env.DB.prepare("DELETE FROM favourites WHERE visitor_id = ? AND item_id = ?").bind(w.visitor.id, item.id).run();
  if (result.meta.changes) {
    await logEvent(c.env, c.req.raw, {
      collectionId: w.row.id,
      visitorId: w.visitor.id,
      type: on ? "favourite" : "unfavourite",
      itemId: item.id,
      detail: { filename: item.filename },
    });
  }
  return c.json({ ok: true, favourite: on });
}

gallery.get("/:slug/comments/:itemId", async (c) => {
  const w = await allowed(c);
  if (w instanceof Response) return w;
  const item = await itemIn(c, w.row.id);
  if (!item) return c.json({ error: "That photo isn't in this gallery." }, 404);
  const { results } = await c.env.DB.prepare("SELECT * FROM comments WHERE item_id = ? ORDER BY created_at").bind(item.id).all<CommentRow>();
  return c.json({ comments: results.map((r) => commentOf(r, w.visitor?.id)) });
});

gallery.post("/:slug/comments/:itemId", async (c) => {
  const w = await allowed(c);
  if (w instanceof Response) return w;
  if (!w.row.allow_comments && !w.admin) return c.json({ error: "Comments are turned off for this gallery." }, 403);
  const item = await itemIn(c, w.row.id);
  if (!item) return c.json({ error: "That photo isn't in this gallery." }, 404);
  const body = (await c.req.json().catch(() => ({}))) as { body?: string; name?: string };
  const text = String(body.body ?? "").trim().slice(0, 2000);
  if (!text) return c.json({ error: "Write a comment first." }, 400);
  const fromAdmin = !w.visitor;
  const author = fromAdmin ? "VeganBuzz" : w.visitor!.name || String(body.name ?? "").trim().slice(0, 100) || w.visitor!.email || "Guest";
  if (w.visitor && !w.visitor.name && body.name) {
    await c.env.DB.prepare("UPDATE visitors SET name = ? WHERE id = ?").bind(author, w.visitor.id).run();
  }
  const row: CommentRow = {
    id: newId(),
    collection_id: w.row.id,
    item_id: item.id,
    visitor_id: w.visitor?.id ?? null,
    author,
    from_admin: fromAdmin ? 1 : 0,
    body: text,
    created_at: now(),
  };
  await c.env.DB.prepare(
    "INSERT INTO comments (id, collection_id, item_id, visitor_id, author, from_admin, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(row.id, row.collection_id, row.item_id, row.visitor_id, row.author, row.from_admin, row.body, row.created_at)
    .run();
  if (w.visitor) {
    await logEvent(c.env, c.req.raw, {
      collectionId: w.row.id,
      visitorId: w.visitor.id,
      type: "comment",
      itemId: item.id,
      detail: { filename: item.filename, text: text.slice(0, 200) },
    });
    c.executionCtx.waitUntil(notifyComment(c, w, item, author, text).catch((e) => console.error("comment note", e)));
  }
  return c.json({ comment: commentOf(row, w.visitor?.id) });
});

gallery.delete("/:slug/comments/:itemId/:commentId", async (c) => {
  const w = await allowed(c);
  if (w instanceof Response) return w;
  const visitorId = w.visitor?.id ?? null;
  const result = w.visitor
    ? await c.env.DB.prepare("DELETE FROM comments WHERE id = ? AND collection_id = ? AND visitor_id = ?").bind(c.req.param("commentId"), w.row.id, visitorId).run()
    : await c.env.DB.prepare("DELETE FROM comments WHERE id = ? AND collection_id = ? AND from_admin = 1").bind(c.req.param("commentId"), w.row.id).run();
  return c.json({ ok: result.meta.changes > 0 });
});

interface CommentRow {
  id: string;
  collection_id: string;
  item_id: string;
  visitor_id: string | null;
  author: string;
  from_admin: number;
  body: string;
  created_at: string;
}

export function commentOf(r: CommentRow, visitorId?: string | null): Comment {
  return {
    id: r.id,
    itemId: r.item_id,
    author: r.author,
    fromAdmin: Boolean(r.from_admin),
    body: r.body,
    createdAt: r.created_at,
    mine: visitorId ? r.visitor_id === visitorId : Boolean(r.from_admin),
  };
}

gallery.get("/:slug/download/:itemId", async (c) => {
  const w = await allowed(c);
  if (w instanceof Response) return w;
  if (!w.row.allow_download && !w.admin) return c.json({ error: "Downloads are turned off for this gallery." }, 403);
  const item = await itemIn(c, w.row.id);
  if (!item) return c.json({ error: "That file isn't in this gallery." }, 404);
  const range = c.req.header("range");
  if (w.visitor && (!range || /^bytes=0-/.test(range))) {
    await logEvent(c.env, c.req.raw, { collectionId: w.row.id, visitorId: w.visitor.id, type: "download", itemId: item.id, detail: { filename: item.filename, bytes: item.size } });
    c.executionCtx.waitUntil(notifyDownload(c, w, item.filename).catch((e) => console.error("download note", e)));
  }
  return serveOriginal(c, item);
});

gallery.get("/:slug/zip", async (c) => {
  const w = await allowed(c);
  if (w instanceof Response) return w;
  if (!w.row.allow_download && !w.admin) return c.json({ error: "Downloads are turned off for this gallery." }, 403);
  const setId = c.req.query("set") || null;
  const onlyFavourites = c.req.query("favourites") === "1";
  let rows = await getItems(c.env, w.row.id);
  const sets = await getSets(c.env, w.row.id);
  if (setId) rows = rows.filter((r) => r.set_id === setId);
  if (onlyFavourites) {
    if (!w.visitor) return c.json({ error: "No favourites to download in a preview." }, 400);
    const { results } = await c.env.DB.prepare("SELECT item_id FROM favourites WHERE visitor_id = ?").bind(w.visitor.id).all<{ item_id: string }>();
    const ids = new Set(results.map((r) => r.item_id));
    rows = rows.filter((r) => ids.has(r.id));
  }
  if (!rows.length) return c.json({ error: "There's nothing to download here." }, 404);
  const setName = setId ? sets.find((s) => s.id === setId)?.name : null;
  const label = onlyFavourites ? "Favourites" : (setName ?? "");
  const response = zipResponse(c, w.row.name + (label ? ` - ${label}` : ""), rows, sets);
  if (w.visitor) {
    const bytes = rows.reduce((sum, r) => sum + r.size, 0);
    await logEvent(c.env, c.req.raw, {
      collectionId: w.row.id,
      visitorId: w.visitor.id,
      type: "zip",
      detail: { set: setName ?? (onlyFavourites ? "Favourites" : "Everything"), count: rows.length, bytes },
    });
    c.executionCtx.waitUntil(notifyDownload(c, w, `${rows.length} files (${label || "everything"})`).catch((e) => console.error("download note", e)));
  }
  return response;
});

gallery.post("/:slug/selection", async (c) => {
  const w = await allowed(c);
  if (w instanceof Response) return w;
  if (!w.visitor) return c.json({ error: "You're previewing: your clients send their selection from here." }, 400);
  const body = (await c.req.json().catch(() => ({}))) as { note?: string };
  const note = String(body.note ?? "").trim().slice(0, 2000);
  const { results } = await c.env.DB.prepare(
    `SELECT a.filename, s.name AS set_name FROM favourites f JOIN items i ON i.id = f.item_id JOIN assets a ON a.id = i.asset_id JOIN sets s ON s.id = i.set_id
     WHERE f.visitor_id = ? ORDER BY s.position, i.position`,
  )
    .bind(w.visitor.id)
    .all<{ filename: string; set_name: string }>();
  if (!results.length) return c.json({ error: "Tap the heart on your favourites first." }, 400);
  const time = now();
  await c.env.DB.prepare("UPDATE collections SET selection_sent_at = ? WHERE id = ?").bind(time, w.row.id).run();
  await logEvent(c.env, c.req.raw, { collectionId: w.row.id, visitorId: w.visitor.id, type: "selection", detail: { count: results.length, note } });
  const settings = await getSettings(c.env);
  if (settings.email.notifyOnSelection && settings.email.notifyEmail) {
    const person = w.visitor.name || w.visitor.email || "Your client";
    const mail = noteEmail(
      c.env.PUBLIC_URL,
      `${person} sent their selection: ${results.length} from ${w.row.name}`,
      [
        `${person}${w.visitor.email && w.visitor.name ? ` (${w.visitor.email})` : ""} picked ${results.length} favourite${results.length === 1 ? "" : "s"} in ${w.row.name}.`,
        ...(note ? [`Their note: “${note}”`] : []),
        results.map((r) => `${r.filename}  (${r.set_name})`).join("\n"),
      ],
      `${c.env.PUBLIC_URL}/admin/collections/${w.row.id}?filter=favourites`,
      "See their favourites",
    );
    c.executionCtx.waitUntil(sendEmail(c.env, settings.email, { to: settings.email.notifyEmail, subject: `Selection from ${person}: ${w.row.name}`, ...mail }).then(() => {}));
  }
  return c.json({ ok: true, sentAt: time, count: results.length });
});

async function notifyComment(c: C, w: Who, item: ItemRow, author: string, text: string) {
  const settings = await getSettings(c.env);
  if (!settings.email.notifyOnComment || !settings.email.notifyEmail || !w.visitor) return;
  // One note per person per ten minutes: a burst of comments is one email.
  const earlier = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM events WHERE visitor_id = ? AND type = 'comment' AND created_at > ?",
  )
    .bind(w.visitor.id, new Date(Date.now() - 10 * 60_000).toISOString())
    .first<{ n: number }>();
  if ((earlier?.n ?? 0) > 1) return;
  const mail = noteEmail(
    c.env.PUBLIC_URL,
    `${author} commented in ${w.row.name}`,
    [`On ${item.filename}:`, `“${text}”`],
    `${c.env.PUBLIC_URL}/admin/collections/${w.row.id}?item=${item.id}`,
    "Reply",
  );
  await sendEmail(c.env, settings.email, { to: settings.email.notifyEmail, subject: `New comment: ${w.row.name}`, ...mail });
}

async function notifyDownload(c: C, w: Who, what: string) {
  const settings = await getSettings(c.env);
  if (!settings.email.notifyOnDownload || !settings.email.notifyEmail || !w.visitor) return;
  const earlier = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM events WHERE visitor_id = ? AND type IN ('download', 'zip') AND created_at > ?",
  )
    .bind(w.visitor.id, new Date(Date.now() - 60 * 60_000).toISOString())
    .first<{ n: number }>();
  if ((earlier?.n ?? 0) > 1) return;
  const person = w.visitor.name || w.visitor.email || "Your client";
  const mail = noteEmail(c.env.PUBLIC_URL, `${person} downloaded from ${w.row.name}`, [`They downloaded ${what}.`], `${c.env.PUBLIC_URL}/admin/collections/${w.row.id}?tab=activity`, "See the activity");
  await sendEmail(c.env, settings.email, { to: settings.email.notifyEmail, subject: `Downloaded: ${w.row.name}`, ...mail });
}

