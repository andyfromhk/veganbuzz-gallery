import type { Env } from "./env";
import { deviceOf, now, placeOf } from "./util";

export async function logEvent(
  env: Env,
  request: Request,
  e: { collectionId: string; visitorId: string | null; type: string; itemId?: string | null; detail?: Record<string, unknown> },
): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO events (collection_id, visitor_id, type, item_id, detail, device, place, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(
      e.collectionId,
      e.visitorId,
      e.type,
      e.itemId ?? null,
      JSON.stringify(e.detail ?? {}),
      deviceOf(request.headers.get("user-agent")),
      placeOf(request),
      now(),
    )
    .run();
}

/** Counts a failed attempt; true when there have been too many lately. */
export async function tooManyAttempts(env: Env, key: string, limit: number, windowMinutes: number, record: boolean): Promise<boolean> {
  const t = Date.now();
  const row = await env.DB.prepare("SELECT count, reset_at FROM attempts WHERE key = ?").bind(key).first<{ count: number; reset_at: number }>();
  const active = row && row.reset_at > t ? row.count : 0;
  if (!record) return active >= limit;
  await env.DB.prepare(
    "INSERT INTO attempts (key, count, reset_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET count = excluded.count, reset_at = excluded.reset_at",
  )
    .bind(key, active + 1, row && row.reset_at > t ? row.reset_at : t + windowMinutes * 60_000)
    .run();
  return active + 1 >= limit;
}
