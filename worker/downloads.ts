import type { Context } from "hono";
import type { ItemRow, SetRow } from "./db";
import type { Env } from "./env";
import { attachment, safeName } from "./util";
import { planZip, uniqueNames, writeZip, type ZipEntry } from "./zip";

/** One original file, as a download (resumable). */
export async function serveOriginal(c: Context<{ Bindings: Env }>, item: ItemRow): Promise<Response> {
  const object = await c.env.MEDIA.get(`a/${item.asset_id}/original`, { range: c.req.raw.headers });
  if (!object) return c.json({ error: "The file is missing from storage." }, 404);
  const headers = new Headers({
    "content-type": item.content_type || "application/octet-stream",
    "content-disposition": attachment(item.filename),
    "accept-ranges": "bytes",
    "cache-control": "private, no-store",
    etag: object.httpEtag,
  });
  const range = object.range as { offset?: number; length?: number } | undefined;
  if (range && c.req.header("range")) {
    const offset = range.offset ?? 0;
    const length = range.length ?? object.size - offset;
    headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set("content-length", String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set("content-length", String(object.size));
  return new Response(object.body, { headers });
}

/** Many originals as one zip, with a folder per set when there's more than one. */
export function zipResponse(c: Context<{ Bindings: Env }>, title: string, rows: ItemRow[], sets: Pick<SetRow, "id" | "name">[]): Response {
  const setNames = new Map(sets.map((s) => [s.id, safeName(s.name)]));
  const folders = new Set(rows.map((r) => r.set_id)).size > 1;
  const usable = rows.filter((r) => r.crc32 !== null);
  const names = uniqueNames(usable.map((r) => (folders ? `${setNames.get(r.set_id) ?? "Files"}/` : "") + safeName(r.filename)));
  const entries: ZipEntry[] = usable.map((r, i) => ({
    name: names[i],
    size: r.size,
    crc32: r.crc32!,
    date: new Date(r.created_at),
    open: async () => (await c.env.MEDIA.get(`a/${r.asset_id}/original`))?.body ?? null,
  }));
  const plan = planZip(entries);
  const { readable, writable } = new FixedLengthStream(plan.length);
  c.executionCtx.waitUntil(writeZip(plan, writable).catch((error) => console.error("zip failed", error)));
  return new Response(readable, {
    headers: {
      "content-type": "application/zip",
      "content-disposition": attachment(`${safeName(title)}.zip`),
      "cache-control": "private, no-store",
    },
  });
}
