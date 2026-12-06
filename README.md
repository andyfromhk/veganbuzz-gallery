# VeganBuzz Gallery

Client galleries for proofing and delivery, on your own Cloudflare account:
upload a shoot, send the client a link, they heart their favourites and leave
comments, and you turn their picks into a final delivery they can download.

- **Proofing**: watermarked previews, favourites, comments, "Send my
  selection". No downloads.
- **Final delivery**: no watermark, full-size downloads, one at a time or
  everything as a zip.
- Sets show as tabs. Videos go in their own set, **Videos**, automatically.
- Pinterest-style masonry layout, on phones too.
- Password on every gallery: the client's name (Vega Cafe → `vega-cafe`) to
  start with. Not case-sensitive.
- The email to your client: cover photo, a button, the password and your
  signature. Each person gets their own link, so you see who opened it.
- Activity: who opened it and when, from which device and city, what they
  downloaded, favourited and said, and who clicked the link in your email.
- Your logo as the watermark, with its size, opacity, position and colour.

It runs at **gallery.veganbuzz.com.au**: the admin is at `/admin`, and each
gallery at its own address, like `gallery.veganbuzz.com.au/2026-may-vega-cafe`.

## Set up (once)

You need:

- Cloudflare's **Workers Paid** plan (you have it),
- `veganbuzz.com.au`'s DNS on Cloudflare,
- [Node.js](https://nodejs.org) 22 or newer on your computer.

Then, in Terminal, get the code and go into its folder:

```bash
git clone https://github.com/andyfromhk/veganbuzz-gallery.git
```

```bash
cd veganbuzz-gallery
```

```bash
npm install
```

```bash
npm run setup
```

It logs you in to Cloudflare (a browser window opens the first time), then:

1. creates the database (in Oceania) and writes its ID into `wrangler.jsonc`:
   commit that change,
2. creates its tables,
3. creates the file storage for photos and videos (R2, in Oceania),
4. turns on email sending from `veganbuzz.com.au`: it's already on if the
   tracker is set up,
5. builds and deploys the app to `gallery.veganbuzz.com.au` (Cloudflare adds
   the address to your DNS),
6. asks for your admin password (or makes one) and saves it on Cloudflare and
   in `.admin.env` in this folder on your computer (not in git).

Run it again any time: it skips what's done and keeps your password.

Then log in at `gallery.veganbuzz.com.au/admin` and open **Settings**: check
the watermark, your signature and where notifications go.

<details><summary>Another address?</summary>

Change `PUBLIC_URL` under `vars` and the `pattern` under `routes` in
`wrangler.jsonc`, then run `npm run setup` again. The sender
(`FROM_EMAIL`, `FROM_NAME`) is there too; the reply-to address and your
signature are in the admin's Settings.

</details>

## A shoot, start to finish

1. **New collection.** Type the client's name: the collection's name
   (“2026 May Vega Cafe”) and password (`vega-cafe`) fill themselves in. Pick
   **Proofing** or **Final delivery**. It starts as a draft that only you can
   see.
2. **Upload.** Drag photos and videos onto the page, or **Add media**. Videos
   go to the Videos set by themselves. Big files are fine. Keep the tab open
   until the upload panel says everything's done: your browser makes the
   previews and watermarks as it uploads.
3. **Arrange.** Add sets (they're the tabs your client sees), drag photos to
   reorder them or onto another set, sort by file name. Choose the cover with
   ⋯ → Set as cover, and in Settings → Cover, click the part of the photo that
   must always show.
4. **Share.** Share → **Publish and send**. Send yourself a test first if you
   like, or Preview the email. Separate several addresses with commas: each
   person gets their own link.
5. **The client chooses.** They heart their favourites, comment on any photo
   or video, and press **Send my selection**. You get an email for the
   selection and for comments (Settings → Notifications).
6. **See their picks.** In the collection, **Favourites** shows what they
   hearted (pick a person if several chose), **With comments** shows the
   photos with comments. Reply in the photo's comments. **Copy file names**
   gives you a list to find them in Lightroom.
7. **Deliver.** Favourites → **Create delivery collection**: a new final
   delivery with just those photos and videos, same client, password and
   sets. Upload your edited files there: files with the same names replace
   the proofs and keep their place. Then Share → Send.

**Activity** (in each collection) shows who opened it, when, from where, and
what they did. The collections page shows when each was last opened.

## The watermark

Settings → Watermark: your logo (a PNG or SVG with a see-through background),
its size, opacity, position (a corner, the centre, or tiled across the photo)
and colour (white, dark, or as uploaded). The sample shows it on one of your
photos.

The watermark is part of the preview images themselves, so it can't be
removed by saving the image. When you change it, your browser redoes the
previews of every photo: keep the admin open until the counter at the top
finishes. Each collection has its own Watermark switch (Settings → Client
features): proofing has it on, delivery off.

Videos play with the logo laid over them.

## Good to know

- **Video protection is lighter than photo protection.** A video's
  watermark is laid over it while it plays, and the browser has to load the
  real file to play it, so someone determined could save it. For unreleased
  work, upload a lower-resolution or watermarked export for proofing, and the
  full one in the delivery.
- **HEIC photos** (straight off an iPhone) only get previews when uploaded
  from Safari. Export JPEGs from Lightroom and it doesn't matter.
- **Downloads** are the original files, exactly as uploaded. “Download all”
  makes one zip with a folder per set, and starts straight away whatever its
  size (photos and videos don't compress, so it isn't compressed).
- **Library** (top bar) shows every photo and video from every collection,
  newest first, grouped by month. A file used in two collections (a proof and
  its delivery) shows once. The month is the collection's shoot date, or the
  upload date if it has none. Search by file, collection or client name; open
  a photo and ⓘ shows which collections it's in, with links to it there.
- **Closing dates** (Settings → Privacy) end at midnight Brisbane time.
- **Deleting** a collection deletes its files too, unless another collection
  uses them (a delivery made from favourites shares the proofing's files until
  you replace them).
- **Unfinished uploads** (a closed tab mid-upload) are cleared away every
  night.
- **Logging in**: 8 wrong tries locks the admin for 15 minutes; 10 wrong
  gallery passwords lock that gallery for that person for 15 minutes.

## Costs

Everything runs on your Workers Paid plan. The only thing likely to add up is
storage: R2 includes 10 GB, then about US$0.015 per GB a month (roughly 1.5
cents per GB), and clients viewing and downloading doesn't cost anything
extra. Delete old collections to keep it down. Cloudflare's pricing pages
have the current numbers.

## Changing the app

After changing the code, deploy with:

```bash
npm run ship
```

If a change adds a file to `migrations/`, run `npm run db:migrate` first.

To try it on your computer: put these in a `.dev.vars` file in this folder (not in git):

```
ADMIN_PASSWORD=letmein
SESSION_SECRET=any-long-random-text
PUBLIC_URL=http://localhost:5173
```

then:

```bash
npm run db:migrate:local
```

```bash
npm run dev
```

and open `http://localhost:5173/admin`. Emails aren't sent locally: they're
saved as files under `.wrangler/tmp/email`, and the terminal says where.

`npm run check` checks the types; `npm test` tests the zip writer.

<details><summary>How it's built</summary>

- `worker/`: the Cloudflare Worker (Hono). `gallery.ts` is the client side's
  API, `admin.ts` yours, `uploads.ts` the uploads (big files go in 16 MB
  parts), `media.ts` serves previews and videos through signed, expiring
  links, `downloads.ts` and `zip.ts` the downloads (zips are streamed, using
  checksums the browser worked out while uploading), `email.ts` the emails.
- `src/gallery/`: the client's gallery page. `src/admin/`: the admin.
  `src/ui/`: what they share (masonry, lightbox, comments). `src/admin/images.ts`
  makes the previews and watermarks in the browser.
- `migrations/`: the database tables (D1). Photos and videos are in R2: the
  original, two previews and their watermarked copies.
- Logins and gallery access are signed cookies; passwords and the
  `SESSION_SECRET` are Cloudflare secrets.

</details>
