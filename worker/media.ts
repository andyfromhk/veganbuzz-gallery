// /m/...: the photos and videos themselves, after checking the link's
// signature and that this browser may see the collection.

import type { Context } from "hono";
import { checkMediaUrl, isAdmin, readAccess, VARIANTS } from "./auth";
import type { Env } from "./env";
import { getSettings } from "./settings";

type C = Context<{ Bindings: Env }>;

export async function serveMedia(c: C): Promise<Response> {
  const assetId = c.req.param("assetId") ?? "";
  const variant = c.req.param("variant") ?? "";
  const scope = c.req.query("c") ?? "";
  if (assetId === "cover") {
    // A collection's email cover: /m/cover/<collectionId>, for email links only.
    if (scope !== "email" || !(await checkMediaUrl(c.env, assetId, variant, scope, c.req.query("e") ?? "", c.req.query("s") ?? ""))) {
      return c.text("This link has expired.", 403);
    }
    return serveObject(c, `c/${variant}/email-cover.jpg`, "private, max-age=86400");
  }
  if (!VARIANTS.includes(variant as never)) return c.text("Not found", 404);
  if (!(await checkMediaUrl(c.env, assetId, variant, scope, c.req.query("e") ?? "", c.req.query("s") ?? ""))) {
    return c.text("This link has expired. Reload the page.", 403);
  }
  if (scope === "email") {
    if (variant === "video") return c.text("Not found", 404);
  } else if (scope === "admin") {
    if (!(await isAdmin(c))) return c.text("Please log in.", 401);
  } else if (!(await readAccess(c, scope)) && !(await isAdmin(c))) {
    return c.text("Please open the gallery first.", 401);
  }
  const key = `a/${assetId}/${variant === "video" ? "original" : variant}`;
  return serveObject(c, key, "private, max-age=86400");
}

/** The watermark logo: yours from Settings, or the VeganBuzz logo. Public. */
export async function serveLogo(c: C): Promise<Response> {
  const settings = await getSettings(c.env);
  if (!settings.watermark.logo) return c.env.ASSETS.fetch(new URL("/brand/watermark-logo.png", c.req.url));
  return serveObject(c, `brand/${settings.watermark.logo}`, "public, max-age=300");
}

/** An R2 object with ranges (videos seek) and conditional requests. */
async function serveObject(c: C, key: string, cacheControl: string): Promise<Response> {
  const hasRange = Boolean(c.req.header("range"));
  const object = await c.env.MEDIA.get(key, { range: hasRange ? c.req.raw.headers : undefined, onlyIf: c.req.raw.headers });
  if (!object) return c.text("Not found", 404);
  const headers = new Headers({
    "accept-ranges": "bytes",
    "cache-control": cacheControl,
    etag: object.httpEtag,
    "content-type": object.httpMetadata?.contentType ?? "application/octet-stream",
    "x-content-type-options": "nosniff",
    // Opened on its own (an SVG logo, say), a file can't run anything.
    "content-security-policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
  });
  if (!("body" in object) || !object.body) return new Response(null, { status: 304, headers });
  const range = object.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (hasRange && range) {
    const offset = range.suffix !== undefined ? object.size - range.suffix : (range.offset ?? 0);
    const length = range.suffix !== undefined ? range.suffix : (range.length ?? object.size - offset);
    headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set("content-length", String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set("content-length", String(object.size));
  return new Response(object.body, { headers });
}
