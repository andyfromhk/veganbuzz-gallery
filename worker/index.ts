// VeganBuzz Gallery's Worker: the API, the media, and the two pages.

import { Hono } from "hono";
import { admin } from "./admin";
import { deleteAssetFiles } from "./db";
import type { Env } from "./env";
import { gallery } from "./gallery";
import { serveLogo, serveMedia } from "./media";

const app = new Hono<{ Bindings: Env }>();

// Changes only from our own pages (a form on another site can't post here).
app.use("/api/*", async (c, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    const origin = c.req.header("origin");
    if (origin && new URL(origin).host !== new URL(c.req.url).host) return c.json({ error: "Not allowed from another site." }, 403);
  }
  await next();
  c.header("cache-control", "no-store");
});

app.route("/api/admin", admin);
app.route("/api/g", gallery);
app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

app.get("/m/logo", serveLogo);
app.get("/m/:assetId/:variant", serveMedia);

const adminPage = (c: { env: Env; req: { url: string } }) => c.env.ASSETS.fetch(new URL("/admin", c.req.url));
app.get("/admin", adminPage);
app.get("/admin/*", adminPage);

app.onError((error, c) => {
  console.error(error);
  return c.json({ error: `Something went wrong: ${error.message}` }, 500);
});

/** Nightly: uploads that never finished (a closed tab), and old password tries. */
async function cleanUp(env: Env) {
  const dayAgo = new Date(Date.now() - 86400_000).toISOString();
  const { results } = await env.DB.prepare("SELECT id, upload_id FROM assets WHERE status = 'uploading' AND created_at < ? LIMIT 500")
    .bind(dayAgo)
    .all<{ id: string; upload_id: string | null }>();
  if (results.length) {
    await deleteAssetFiles(env, results);
    await env.DB.batch(results.map((r) => env.DB.prepare("DELETE FROM assets WHERE id = ?").bind(r.id)));
  }
  await env.DB.prepare("DELETE FROM attempts WHERE reset_at < ?").bind(Date.now()).run();
}

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(cleanUp(env));
  },
} satisfies ExportedHandler<Env>;
