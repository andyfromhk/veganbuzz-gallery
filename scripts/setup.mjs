#!/usr/bin/env node
// One-time setup of the gallery on your Cloudflare account. From this repo's folder:
//
//   npm install
//   npm run setup
//
// It logs you in to Cloudflare (a browser window opens the first time),
// creates the database and its tables, the file storage, turns on email
// sending for your domain, builds and deploys the app, and sets your admin
// password. Safe to run again: it skips whatever is already done, and keeps
// your password.

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const dir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const configFile = resolve(dir, "wrangler.jsonc");
const adminFile = resolve(dir, ".admin.env");
const DB = "veganbuzz-gallery";
const BUCKET = "veganbuzz-gallery";

const bold = (text) => `\x1b[1m${text}\x1b[0m`;
const step = (n, text) => console.log(`\n${bold(`${n}. ${text}`)}`);
const ok = (text) => console.log(`   ✓ ${text}`);
const note = (text) => console.log(`   • ${text}`);
const stop = (text) => {
  console.error(`\n✗ ${text}`);
  process.exit(1);
};

/** Runs a command in the repo's folder. capture: return its output instead of showing it. */
function run(command, args, { capture = false, input } = {}) {
  const result = spawnSync(command, args, {
    cwd: dir,
    encoding: "utf8",
    input,
    stdio: capture ? ["pipe", "pipe", "pipe"] : [input === undefined ? "inherit" : "pipe", "inherit", "inherit"],
    shell: process.platform === "win32",
  });
  return { ok: result.status === 0, out: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}
const wrangler = (args, options) => run("npx", ["wrangler", ...args], options);

/** wrangler.jsonc without its comment lines and trailing commas. */
function readConfig() {
  const text = readFileSync(configFile, "utf8")
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line))
    .join("\n")
    .replace(/,(\s*[}\]])/g, "$1");
  return JSON.parse(text);
}

const vars = readConfig().vars ?? {};
const publicUrl = String(vars.PUBLIC_URL ?? "").replace(/\/$/, "");
const fromDomain = String(vars.FROM_EMAIL ?? "").split("@")[1];
if (!publicUrl) stop("Set PUBLIC_URL in wrangler.jsonc first.");
if (!fromDomain) stop("Set FROM_EMAIL in wrangler.jsonc first.");

console.log(bold("VeganBuzz Gallery setup"));
console.log(`Address: ${publicUrl}\nEmails from: ${vars.FROM_EMAIL}`);

step(1, "Cloudflare login");
if (wrangler(["whoami", "--json"], { capture: true }).ok) ok("Already logged in");
else {
  note("A browser window opens: log in to Cloudflare and allow access.");
  if (!wrangler(["login"]).ok) stop("Login didn't finish. Run npm run setup again.");
  ok("Logged in");
}

step(2, "Database");
const findDb = () => {
  const list = wrangler(["d1", "list", "--json"], { capture: true });
  if (!list.ok) stop(`Couldn't list your databases:\n${list.out}`);
  return JSON.parse(list.out.slice(list.out.indexOf("["))).find((db) => db.name === DB);
};
let db = findDb();
if (db) ok(`"${DB}" already exists`);
else {
  if (!wrangler(["d1", "create", DB, "--location", "oc"], { capture: true }).ok) stop("Couldn't create the database.");
  db = findDb();
  if (!db) stop("The database was created but can't be found. Run npm run setup again.");
  ok(`Created "${DB}" (in Oceania, close to you)`);
}
const configText = readFileSync(configFile, "utf8");
const withId = configText.replace(/("database_id":\s*")[^"]*(")/, `$1${db.uuid}$2`);
if (withId !== configText) {
  writeFileSync(configFile, withId);
  ok("Saved its ID in wrangler.jsonc (commit this change)");
}

step(3, "Tables");
note("If wrangler asks to confirm, answer yes.");
if (!wrangler(["d1", "migrations", "apply", DB, "--remote"]).ok) stop("Couldn't create the tables.");
ok("Tables ready");

step(4, "File storage for photos and videos (R2)");
const buckets = wrangler(["r2", "bucket", "list"], { capture: true });
if (buckets.ok && new RegExp(`\\b${BUCKET}\\b`).test(buckets.out)) ok(`"${BUCKET}" already exists`);
else if (wrangler(["r2", "bucket", "create", BUCKET, "--location", "oc"], { capture: true }).ok) ok(`Created "${BUCKET}" (in Oceania)`);
else stop(`Couldn't create the "${BUCKET}" bucket. Turn on R2 first: Cloudflare dashboard → R2 Object Storage. Then run npm run setup again.`);

step(5, `Email sending from ${fromDomain}`);
const enabled = wrangler(["email", "sending", "enable", fromDomain], { capture: true });
if (enabled.ok) ok(`Email sending is on for ${fromDomain}`);
else if (/already|exists|enabled/i.test(enabled.out)) ok(`Email sending was already on for ${fromDomain}`);
else {
  note(`Wrangler said:\n${enabled.out.trim().split("\n").slice(-4).join("\n")}`);
  note("Turn it on in the Cloudflare dashboard instead: Email → Email Sending → Onboard domain. The rest carries on.");
}

step(6, "Build and deploy");
if (!run("npm", ["run", "build"]).ok) stop("The build didn't work: see the message above.");
if (!wrangler(["deploy"]).ok) stop("The deploy didn't work: see wrangler's message above.");
ok(`Deployed to ${publicUrl}`);

step(7, "Admin password");
const saved = existsSync(adminFile) ? readFileSync(adminFile, "utf8") : "";
let password = /^ADMIN_PASSWORD=(.+)$/m.exec(saved)?.[1]?.trim() ?? "";
let sessionSecret = /^SESSION_SECRET=(\S+)$/m.exec(saved)?.[1] ?? "";
const secrets = wrangler(["secret", "list"], { capture: true }).out;
if (password) ok("Keeping the password saved in the .admin.env file");
else {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  password = (await rl.question("   Choose your admin password (at least 10 characters), or press Enter to have one made: ")).trim();
  rl.close();
  if (password && password.length < 10) stop("That password is too short. Run npm run setup again.");
  if (!password) password = randomBytes(12).toString("base64url");
}
// The session secret signs logins and photo links. Changing it logs everyone
// out, so it's only made once.
if (!sessionSecret && secrets.includes("SESSION_SECRET")) note("SESSION_SECRET is already set on Cloudflare: leaving it.");
else {
  sessionSecret ||= randomBytes(32).toString("hex");
  if (!wrangler(["secret", "put", "SESSION_SECRET"], { input: `${sessionSecret}\n` }).ok) stop("Couldn't save SESSION_SECRET on Cloudflare.");
}
if (!wrangler(["secret", "put", "ADMIN_PASSWORD"], { input: `${password}\n` }).ok) stop("Couldn't save the admin password on Cloudflare.");
writeFileSync(adminFile, `GALLERY_URL=${publicUrl}\nADMIN_PASSWORD=${password}\n${sessionSecret ? `SESSION_SECRET=${sessionSecret}\n` : ""}`);
ok("Saved on Cloudflare, and in the .admin.env file on this computer (not in git)");

step(8, "Check it's live");
// The new version with the password takes a little while to reach every
// Cloudflare location, and a new address a few minutes: wait for both.
let live = false;
let ready = false;
for (let i = 0; i < 30 && !ready; i++) {
  try {
    const response = await fetch(`${publicUrl}/api/admin/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });
    live = true;
    ready = response.ok;
  } catch {
    // Not reachable yet.
  }
  if (!ready) await new Promise((r) => setTimeout(r, 5000));
}
if (ready) ok(`${publicUrl} answers and accepts your password`);
else if (live) note(`${publicUrl} answers but doesn't take the new password yet. Wait a few minutes and log in at ${publicUrl}/admin.`);
else note(`${publicUrl} isn't answering yet (a new address can take a few minutes). Try ${publicUrl}/admin later.`);

console.log(`
${bold("Done.")} Log in at ${bold(`${publicUrl}/admin`)} with:
   ${bold(password)}
(It's also in the .admin.env file.) Then open Settings: check the watermark,
and the email settings, and send yourself a test from any collection's Share.`);
