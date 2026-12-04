// A collection's settings. Everything saves as you go.

import { useState } from "preact/hooks";
import { kindDefaults } from "../shared/defaults";
import { slugify } from "../shared/slug";
import type { CollectionDetail, Kind } from "../shared/types";
import { api } from "../ui/api";
import { Copy, Trash } from "../ui/icons";
import { toast } from "../ui/toast";
import { handleError } from "./App";
import { navigate, onLink } from "./router";

interface Props {
  data: CollectionDetail;
  patch: (change: Partial<CollectionDetail>) => Promise<void>;
}

export function SettingsForm({ data, patch }: Props) {
  const save = (change: Partial<CollectionDetail>, note = "Saved") =>
    patch(change)
      .then(() => toast(note))
      .catch(() => {});

  const text = (key: keyof CollectionDetail, label: string, extra: { hint?: string; type?: "text" | "date" | "email"; placeholder?: string; transform?: (v: string) => string } = {}) => (
    <label class="field">
      <span class="field_label">{label}</span>
      <input
        type={(extra.type ?? "text") as "text"}
        defaultValue={(data[key] as string | null) ?? ""}
        key={`${key}-${data[key]}`}
        placeholder={extra.placeholder}
        onChange={(e) => {
          const value = extra.transform ? extra.transform(e.currentTarget.value) : e.currentTarget.value;
          if (value !== (data[key] ?? "")) save({ [key]: value || (extra.type === "date" ? null : "") } as Partial<CollectionDetail>);
        }}
      />
      {extra.hint && <span class="field_hint">{extra.hint}</span>}
    </label>
  );

  const toggle = (key: keyof CollectionDetail, label: string, hint: string) => (
    <label class="switch">
      <input type="checkbox" checked={Boolean(data[key])} onChange={(e) => save({ [key]: e.currentTarget.checked } as Partial<CollectionDetail>)} />
      <span class="switch_text">
        <span class="switch_label">{label}</span>
        <span class="field_hint">{hint}</span>
      </span>
    </label>
  );

  const origin = new URL(data.url).origin;

  return (
    <div class="settings">
      <section id="general" class="settings_section">
        <h2>General</h2>
        {text("name", "Collection name")}
        <div class="form_row">
          {text("clientName", "Client")}
          {text("eventDate", "Shoot date", { type: "date" })}
        </div>
        {text("clientEmail", "Client email", { hint: "Where the gallery email goes. Separate several with commas.", placeholder: "owner@vegacafe.com.au" })}
        <label class="field">
          <span class="field_label">Gallery address</span>
          <span class="address_field">
            <span>{origin.replace(/^https?:\/\//, "")}/</span>
            <input
              defaultValue={data.slug}
              key={data.slug}
              onChange={(e) => {
                const slug = slugify(e.currentTarget.value);
                e.currentTarget.value = slug;
                if (slug && slug !== data.slug) save({ slug }, "Address changed: links you've already sent won't work").catch(() => {});
              }}
            />
          </span>
          <span class="field_hint">Changing it breaks links you've already sent.</span>
        </label>
        <label class="field">
          <span class="field_label">Type</span>
          <select
            value={data.kind}
            onChange={(e) => {
              const kind = e.currentTarget.value as Kind;
              const defaults = kindDefaults(kind);
              const apply = confirm(
                kind === "delivery"
                  ? "Also switch to the usual delivery settings: downloads on, no watermark, favourites and comments off?"
                  : "Also switch to the usual proofing settings: watermark on, favourites and comments on, downloads off?",
              );
              save(apply ? { kind, ...defaults } : { kind });
            }}
          >
            <option value="proofing">Proofing: the client picks favourites</option>
            <option value="delivery">Final delivery: the finished files</option>
          </select>
        </label>
      </section>

      <section id="privacy" class="settings_section">
        <h2>Privacy</h2>
        <label class="field">
          <span class="field_label">Password</span>
          <span class="copy_field">
            <input
              defaultValue={data.password}
              key={data.password}
              autoComplete="off"
              spellcheck={false}
              onChange={(e) => {
                const password = e.currentTarget.value.trim();
                if (password !== data.password) save({ password }, password ? "Password changed: visitors need the new one" : "Password removed");
              }}
            />
            <button
              type="button"
              class="button"
              data-size="small"
              onClick={async () => {
                await navigator.clipboard.writeText(data.password);
                toast("Password copied");
              }}
            >
              <Copy /> Copy
            </button>
          </span>
          <span class="field_hint">
            Not case-sensitive. Empty for no password.{" "}
            {data.clientName && slugify(data.clientName) !== data.password && (
              <button type="button" class="link_button" onClick={() => save({ password: slugify(data.clientName) }, "Password reset")}>
                Use “{slugify(data.clientName)}”
              </button>
            )}
          </span>
        </label>
        {toggle("requireEmail", "Ask for their email", "Visitors give their email to get in, so you can see who opened it, and their favourites follow them between devices.")}
        {text("expiresAt", "Closes on", { type: "date", hint: "Optional. After this day the gallery says it has expired." })}
      </section>

      <section id="features" class="settings_section">
        <h2>Client features</h2>
        {toggle("allowFavourites", "Favourites", "Clients tap a heart on the photos and videos they like, and can send you their selection.")}
        {toggle("allowComments", "Comments", "Clients leave a comment on any photo or video. You get an email (see Settings).")}
        {toggle("allowDownload", "Downloads", "Single files and “Download all” as a zip, in full size.")}
        <label class="switch">
          <input type="checkbox" checked={data.watermark} onChange={(e) => save({ watermark: e.currentTarget.checked })} />
          <span class="switch_text">
            <span class="switch_label">Watermark</span>
            <span class="field_hint">
              Clients only get watermarked previews, and videos play with your logo over them. Change the logo, size and opacity in{" "}
              <a href="/admin/settings" onClick={onLink}>
                Settings
              </a>
              .
            </span>
          </span>
        </label>
        {toggle("showFilenames", "Show file names", "Handy when a client wants to tell you which photo they mean.")}
        <label class="field">
          <span class="field_label">Message</span>
          <textarea
            defaultValue={data.message}
            key={data.message}
            placeholder="Optional: a few words shown above the photos."
            onChange={(e) => e.currentTarget.value !== data.message && save({ message: e.currentTarget.value })}
          />
        </label>
      </section>

      <section id="cover" class="settings_section">
        <h2>Cover</h2>
        <CoverFocus data={data} save={save} />
      </section>

      <section id="danger" class="settings_section">
        <h2>Delete</h2>
        <p class="field_hint">Deletes the collection, its sets, favourites, comments and activity. Files only go from storage when no other collection uses them.</p>
        <div>
          <button
            type="button"
            class="button"
            data-variant="danger"
            onClick={async () => {
              if (prompt(`Type DELETE to delete “${data.name}” for good.`) !== "DELETE") return;
              try {
                await api(`/api/admin/collections/${data.id}`, { method: "DELETE" });
                toast("Collection deleted");
                navigate("/admin");
              } catch (error) {
                toast(handleError(error), "bad");
              }
            }}
          >
            <Trash /> Delete this collection
          </button>
        </div>
      </section>
    </div>
  );
}

function CoverFocus({ data, save }: { data: CollectionDetail; save: (change: Partial<CollectionDetail>) => Promise<void> }) {
  const item = data.items.find((i) => i.id === data.coverItemId && i.large) ?? data.items.find((i) => i.large && i.kind === "image") ?? data.items.find((i) => i.large);
  const [point, setPoint] = useState({ x: data.coverX, y: data.coverY });
  if (!item?.large) return <p class="field_hint">Upload some photos first. Then pick a cover with ⋯ → Set as cover.</p>;
  return (
    <div class="cover_focus">
      <p class="field_hint">
        {data.coverItemId ? "Click the part of the photo that must always show." : "The first photo is the cover until you pick one (⋯ → Set as cover). Click the part that must always show."}
      </p>
      <div class="cover_focus_layout">
        <button
          type="button"
          class="cover_focus_image"
          onClick={(e) => {
            const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
            const next = { x: Math.round(((e.clientX - box.left) / box.width) * 100), y: Math.round(((e.clientY - box.top) / box.height) * 100) };
            setPoint(next);
            save({ coverX: next.x, coverY: next.y, ...(data.coverItemId ? {} : { coverItemId: item.id }) });
          }}
          aria-label="Choose the cover's focus point"
        >
          <img src={item.large} alt="" />
          <span class="cover_focus_dot" style={{ left: `${point.x}%`, top: `${point.y}%` }} />
        </button>
        <div class="cover_focus_previews">
          <figure>
            <img src={item.large} alt="" style={{ objectPosition: `${point.x}% ${point.y}%` }} class="cover_focus_wide" />
            <figcaption>Computer</figcaption>
          </figure>
          <figure>
            <img src={item.large} alt="" style={{ objectPosition: `${point.x}% ${point.y}%` }} class="cover_focus_tall" />
            <figcaption>Phone</figcaption>
          </figure>
        </div>
      </div>
    </div>
  );
}
