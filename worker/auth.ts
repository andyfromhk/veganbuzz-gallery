// Signed tokens (HMAC-SHA256 with SESSION_SECRET) for the admin login, each
// gallery's access cookie and media links. Nothing to look up per request.

import type { Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { Env } from "./env";
import { base64url, fromBase64url } from "./util";

const keys = new Map<string, Promise<CryptoKey>>();
const encoder = new TextEncoder();

function keyFor(secret: string): Promise<CryptoKey> {
  let key = keys.get(secret);
  if (!key) {
    key = crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    keys.set(secret, key);
  }
  return key;
}

async function hmac(env: Env, text: string): Promise<Uint8Array> {
  const signature = await crypto.subtle.sign("HMAC", await keyFor(secretOf(env)), encoder.encode(text));
  return new Uint8Array(signature);
}

function secretOf(env: Env): string {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 16) throw new Error("SESSION_SECRET isn't set (run npm run setup).");
  return env.SESSION_SECRET;
}

function equal(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Compares two passwords without leaking how much of them matched. */
export async function samePassword(env: Env, given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([hmac(env, `pw:${given}`), hmac(env, `pw:${expected}`)]);
  return equal(base64url(a), base64url(b));
}

export async function signToken(env: Env, payload: Record<string, unknown>): Promise<string> {
  const body = base64url(encoder.encode(JSON.stringify(payload)));
  return `${body}.${base64url(await hmac(env, body))}`;
}

export async function readToken<T extends { x: number }>(env: Env, token: string | undefined): Promise<T | null> {
  if (!token) return null;
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;
  if (!equal(base64url(await hmac(env, body)), signature)) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromBase64url(body))) as T;
    return payload.x > Date.now() ? payload : null;
  } catch {
    return null;
  }
}

// ---------- Admin login ----------

const ADMIN_COOKIE = "vb_admin";
const ADMIN_DAYS = 30;

export async function isAdmin(c: Context<{ Bindings: Env }>): Promise<boolean> {
  const payload = await readToken<{ adm: number; x: number }>(c.env, getCookie(c, ADMIN_COOKIE));
  return payload?.adm === 1;
}

export async function startAdminSession(c: Context<{ Bindings: Env }>): Promise<void> {
  const x = Date.now() + ADMIN_DAYS * 86400_000;
  setCookie(c, ADMIN_COOKIE, await signToken(c.env, { adm: 1, x }), {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
    maxAge: ADMIN_DAYS * 86400,
  });
}

export function endAdminSession(c: Context<{ Bindings: Env }>): void {
  deleteCookie(c, ADMIN_COOKIE, { path: "/", secure: true });
}

// ---------- Gallery access ----------

const GALLERY_DAYS = 60;

export interface Access {
  /** Collection id. */
  c: string;
  /** Visitor id. */
  v: string;
  /** The collection's access version when they were let in. */
  a: number;
  x: number;
}

const galleryCookie = (collectionId: string) => `vbg_${collectionId}`;

export async function readAccess(c: Context<{ Bindings: Env }>, collectionId: string): Promise<Access | null> {
  const access = await readToken<Access>(c.env, getCookie(c, galleryCookie(collectionId)));
  return access?.c === collectionId ? access : null;
}

export async function grantAccess(c: Context<{ Bindings: Env }>, collectionId: string, visitorId: string, accessVersion: number) {
  const x = Date.now() + GALLERY_DAYS * 86400_000;
  const token = await signToken(c.env, { c: collectionId, v: visitorId, a: accessVersion, x });
  setCookie(c, galleryCookie(collectionId), token, {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
    maxAge: GALLERY_DAYS * 86400,
  });
}

// ---------- Media links ----------

export type Variant = "thumb" | "large" | "wm-thumb" | "wm-large" | "video";
export const VARIANTS: Variant[] = ["thumb", "large", "wm-thumb", "wm-large", "video"];

/** Media links last two to three days: long enough to cache, short enough
 * that a link from before the watermark was turned on stops working. */
function expiryDay(): number {
  return Math.floor(Date.now() / 86400_000) + 3;
}

/**
 * A link to one file of an asset. scope: the collection whose access cookie
 * opens it, "admin" (your login), or "email" (opens without a cookie; for the
 * cover photo in emails).
 */
export async function mediaUrl(env: Env, assetId: string, variant: Variant, scope: string, cacheKey?: number, days?: number): Promise<string> {
  const e = days ? Math.floor(Date.now() / 86400_000) + days : expiryDay();
  const signature = base64url((await hmac(env, `m|${assetId}|${variant}|${scope}|${e}`)).slice(0, 12));
  const v = cacheKey ? `&v=${cacheKey}` : "";
  return `/m/${assetId}/${variant}?c=${encodeURIComponent(scope)}&e=${e}${v}&s=${signature}`;
}

export async function checkMediaUrl(env: Env, assetId: string, variant: string, scope: string, e: string, signature: string): Promise<boolean> {
  const day = Number(e);
  if (!Number.isInteger(day) || day < Math.floor(Date.now() / 86400_000)) return false;
  const expected = base64url((await hmac(env, `m|${assetId}|${variant}|${scope}|${day}`)).slice(0, 12));
  return equal(expected, signature);
}
