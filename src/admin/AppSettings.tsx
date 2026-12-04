// Settings for every collection: the watermark and the emails.

import { useEffect, useRef, useState } from "preact/hooks";
import type { CollectionSummary, EmailSettings, Settings, WatermarkSettings } from "../shared/types";
import { api } from "../ui/api";
import { Upload } from "../ui/icons";
import { toast } from "../ui/toast";
import { logoUrl } from "../ui/watermark";
import { handleError } from "./App";
import { decodeImage, watermarkSample } from "./images";
import { watermarkJob } from "./watermarkJob";

const POSITIONS: [WatermarkSettings["position"], string][] = [
  ["top-left", "Top left"],
  ["top-right", "Top right"],
  ["center", "Centre"],
  ["tiled", "Tiled"],
  ["bottom-left", "Bottom left"],
  ["bottom-right", "Bottom right"],
];

export function AppSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [draft, setDraft] = useState<WatermarkSettings | null>(null);
  const [sample, setSample] = useState<{ image: CanvasImageSource; width: number; height: number } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const logoInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = "Settings · VeganBuzz Gallery";
    api<Settings>("/api/admin/settings")
      .then((s) => {
        setSettings(s);
        setDraft(s.watermark);
      })
      .catch((e) => toast(handleError(e), "bad"));
    // A recent photo of yours to try the watermark on.
    api<{ collections: CollectionSummary[] }>("/api/admin/collections")
      .then(async (r) => {
        const cover = r.collections.find((c) => c.cover)?.cover;
        if (!cover) return;
        const blob = await fetch(cover).then((r) => (r.ok ? r.blob() : null)).catch(() => null);
        if (!blob) return;
        const source = await decodeImage(blob);
        setSample(source);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !draft) return;
    const w = sample?.width ?? 1600;
    const h = sample?.height ?? 1067;
    const scale = Math.min(1, 900 / w);
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    watermarkSample(canvas, sample?.image ?? null, draft).catch(() => {});
  }, [draft, sample]);

  if (!settings || !draft) {
    return (
      <div class="center_page">
        <div class="spinner" />
      </div>
    );
  }

  const changed = (["size", "opacity", "position", "colour"] as const).some((k) => draft[k] !== settings.watermark[k]);

  const saveWatermark = async () => {
    try {
      const next = await api<Settings>("/api/admin/settings", { method: "PUT", body: { watermark: draft } });
      setSettings(next);
      setDraft(next.watermark);
      toast("Watermark saved. Updating your previews in the background.");
      watermarkJob.start();
    } catch (error) {
      toast(handleError(error), "bad");
    }
  };

  const saveEmail = async (change: Partial<EmailSettings>) => {
    try {
      const next = await api<Settings>("/api/admin/settings", { method: "PUT", body: { email: change } });
      setSettings(next);
      toast("Saved");
    } catch (error) {
      toast(handleError(error), "bad");
    }
  };

  const uploadLogo = async (file: File) => {
    try {
      const response = await fetch("/api/admin/settings/logo", { method: "PUT", headers: { "content-type": file.type }, body: file });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setSettings(result);
      setDraft(result.watermark);
      toast("Logo saved. Updating your previews in the background.");
      watermarkJob.start();
    } catch (error) {
      toast(handleError(error), "bad");
    }
  };

  const email = settings.email;
  const emailText = (key: keyof EmailSettings, label: string, hint?: string, area = false) => (
    <label class="field">
      <span class="field_label">{label}</span>
      {area ? (
        <textarea defaultValue={String(email[key])} key={`${key}-${email[key]}`} rows={6} onChange={(e) => saveEmail({ [key]: e.currentTarget.value })} />
      ) : (
        <input defaultValue={String(email[key])} key={`${key}-${email[key]}`} onChange={(e) => saveEmail({ [key]: e.currentTarget.value })} />
      )}
      {hint && <span class="field_hint">{hint}</span>}
    </label>
  );
  const emailToggle = (key: keyof EmailSettings, label: string) => (
    <label class="switch">
      <input type="checkbox" checked={Boolean(email[key])} onChange={(e) => saveEmail({ [key]: e.currentTarget.checked })} />
      <span class="switch_text">
        <span class="switch_label">{label}</span>
      </span>
    </label>
  );

  return (
    <div class="page settings_page">
      <div class="page_head">
        <h1>Settings</h1>
      </div>

      <section class="settings_section">
        <h2>Watermark</h2>
        <p class="field_hint">Used on every collection with the watermark turned on: baked into the previews clients see, and laid over videos as they play.</p>
        <div class="watermark_layout">
          <div class="watermark_preview">
            <canvas ref={canvasRef} />
          </div>
          <div class="form">
            <div class="field">
              <span class="field_label">Logo</span>
              <div class="logo_row">
                <span class="logo_swatch" data-colour={draft.colour}>
                  <img src={logoUrl(settings.watermark)} alt="Current watermark logo" />
                </span>
                <button type="button" class="button" data-size="small" onClick={() => logoInput.current?.click()}>
                  <Upload /> Upload a logo
                </button>
                {settings.watermark.logo && (
                  <button
                    type="button"
                    class="button"
                    data-size="small"
                    data-variant="ghost"
                    onClick={async () => {
                      const next = await api<Settings>("/api/admin/settings/logo", { method: "DELETE" }).catch((e) => (toast(handleError(e), "bad"), null));
                      if (next) {
                        setSettings(next);
                        setDraft(next.watermark);
                        watermarkJob.start();
                      }
                    }}
                  >
                    Use the VeganBuzz logo
                  </button>
                )}
                <input
                  ref={logoInput}
                  type="file"
                  accept="image/png,image/svg+xml,image/webp"
                  hidden
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0];
                    e.currentTarget.value = "";
                    if (file) uploadLogo(file);
                  }}
                />
              </div>
              <span class="field_hint">A PNG or SVG with a see-through background works best.</span>
            </div>
            <label class="field">
              <span class="field_label">
                Size <output>{Math.round(draft.size * 100)}% of the photo's width</output>
              </span>
              <input type="range" min="5" max="90" step="1" value={Math.round(draft.size * 100)} onInput={(e) => setDraft({ ...draft, size: Number(e.currentTarget.value) / 100 })} />
            </label>
            <label class="field">
              <span class="field_label">
                Opacity <output>{Math.round(draft.opacity * 100)}%</output>
              </span>
              <input type="range" min="5" max="100" step="1" value={Math.round(draft.opacity * 100)} onInput={(e) => setDraft({ ...draft, opacity: Number(e.currentTarget.value) / 100 })} />
            </label>
            <fieldset class="field">
              <legend class="field_label">Position</legend>
              <div class="segmented" data-columns="3">
                {POSITIONS.map(([value, label]) => (
                  <button key={value} type="button" aria-pressed={draft.position === value} onClick={() => setDraft({ ...draft, position: value })}>
                    {label}
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset class="field">
              <legend class="field_label">Colour</legend>
              <div class="segmented">
                {(
                  [
                    ["white", "White"],
                    ["dark", "Dark"],
                    ["original", "As uploaded"],
                  ] as const
                ).map(([value, label]) => (
                  <button key={value} type="button" aria-pressed={draft.colour === value} onClick={() => setDraft({ ...draft, colour: value })}>
                    {label}
                  </button>
                ))}
              </div>
            </fieldset>
            <div class="dialog_actions">
              <button type="button" class="button" disabled={!changed} onClick={() => setDraft(settings.watermark)}>
                Undo changes
              </button>
              <button type="button" class="button" data-variant="primary" disabled={!changed} onClick={saveWatermark}>
                Save watermark
              </button>
            </div>
            <p class="field_hint">Saving remakes the watermarked previews of every photo, in this browser. Keep the admin open until the counter at the top finishes.</p>
          </div>
        </div>
      </section>

      <section class="settings_section">
        <h2>Emails</h2>
        <div class="form_row">
          {emailText("fromName", "Sender name")}
          {emailText("replyTo", "Replies go to")}
        </div>
        {emailText("proofingSubject", "Proofing email: subject")}
        {emailText("proofingMessage", "Proofing email: message", undefined, true)}
        {emailText("deliverySubject", "Delivery email: subject")}
        {emailText("deliveryMessage", "Delivery email: message", undefined, true)}
        {emailText("signature", "Signature", "Under every message. {client}, {collection}, {link} and {password} are swapped for the collection's own in subjects and messages.", true)}
      </section>

      <section class="settings_section">
        <h2>Notifications</h2>
        {emailText("notifyEmail", "Your email", "Where these notes and your test emails go.")}
        {emailToggle("notifyOnSelection", "When a client sends their selection")}
        {emailToggle("notifyOnComment", "When a client comments (at most one email per person every 10 minutes)")}
        {emailToggle("notifyOnDownload", "When a client downloads (at most one email per person an hour)")}
      </section>

      <section class="settings_section">
        <h2>Your login</h2>
        <p class="field_hint">
          The admin password is the <code>ADMIN_PASSWORD</code> secret on Cloudflare. To change it, run <code>npx wrangler secret put ADMIN_PASSWORD</code> in the gallery
          folder.
        </p>
      </section>
    </div>
  );
}
