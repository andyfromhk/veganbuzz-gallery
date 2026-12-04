// Share: the link and password to copy, and the email to the client.

import { useEffect, useState } from "preact/hooks";
import type { CollectionDetail, Settings } from "../shared/types";
import { api } from "../ui/api";
import { Dialog } from "../ui/Dialog";
import { Copy, Eye, Mail, Send } from "../ui/icons";
import { toast } from "../ui/toast";
import { handleError } from "./App";
import { prepareEmailCover } from "./emailCover";

interface Props {
  data: CollectionDetail;
  patch: (change: Partial<CollectionDetail>) => Promise<void>;
  onClose: () => void;
}

const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);

export function ShareDialog({ data, patch, onClose }: Props) {
  const [to, setTo] = useState(data.clientEmail);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<"send" | "test" | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [results, setResults] = useState<{ to: string; ok: boolean; error?: string }[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);

  useEffect(() => {
    api<Settings>("/api/admin/settings")
      .then((s) => {
        setSettings(s);
        const values = { client: data.clientName || "there", collection: data.name, link: data.url, password: data.password };
        setSubject(fill(data.kind === "proofing" ? s.email.proofingSubject : s.email.deliverySubject, values));
        setMessage(fill(data.kind === "proofing" ? s.email.proofingMessage : s.email.deliveryMessage, values));
      })
      .catch((e) => toast(handleError(e), "bad"));
  }, []);

  const copy = async (text: string, what: string) => {
    await navigator.clipboard.writeText(text);
    toast(`${what} copied`);
  };

  /** A JPEG cover for the email. If it can't be made, the email uses the WebP preview. */
  const makeCover = () => (settings ? prepareEmailCover(data, settings).catch((error) => console.warn(error)) : Promise.resolve());

  const send = async (test: boolean) => {
    setBusy(test ? "test" : "send");
    setResults(null);
    try {
      await makeCover();
      const result = await api<{ results: { to: string; ok: boolean; error?: string }[] }>(`/api/admin/collections/${data.id}/email`, { body: { to, subject, message, test } });
      setResults(result.results);
      const sent = result.results.filter((r) => r.ok).length;
      if (sent) toast(test ? "Test sent to you" : `Sent to ${sent === 1 ? result.results[0].to : `${sent} people`}`);
      if (!test && sent) await patch({ status: "published", clientEmail: data.clientEmail || to }).catch(() => {});
    } catch (error) {
      toast(handleError(error), "bad");
    } finally {
      setBusy(null);
    }
  };

  if (preview !== null) {
    return (
      <Dialog title="Email preview" wide onClose={() => setPreview(null)}>
        <iframe class="email_preview" srcdoc={preview} title="Email preview" sandbox="" />
        <div class="dialog_actions">
          <button type="button" class="button" onClick={() => setPreview(null)}>
            Back
          </button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title="Share" wide onClose={onClose}>
      <div class="share_grid">
        <label class="field">
          <span class="field_label">Gallery link</span>
          <span class="copy_field">
            <input class="input" readOnly value={data.url} onFocus={(e) => e.currentTarget.select()} />
            <button type="button" class="button" data-size="small" onClick={() => copy(data.url, "Link")}>
              <Copy /> Copy
            </button>
          </span>
        </label>
        <label class="field">
          <span class="field_label">Password</span>
          <span class="copy_field">
            <input class="input" readOnly value={data.password || "(no password)"} />
            <button type="button" class="button" data-size="small" disabled={!data.password} onClick={() => copy(data.password, "Password")}>
              <Copy /> Copy
            </button>
          </span>
        </label>
      </div>
      <label class="switch">
        <input type="checkbox" checked={data.status === "published"} onChange={(e) => patch({ status: e.currentTarget.checked ? "published" : "draft" }).catch(() => {})} />
        <span class="switch_text">
          <span class="switch_label">Published</span>
          <span class="field_hint">{data.status === "published" ? "Anyone with the link and password can open it." : "A draft: only you can open it. Sending the email publishes it."}</span>
        </span>
      </label>

      <form
        class="form share_email"
        onSubmit={(e) => {
          e.preventDefault();
          send(false);
        }}
      >
        <h3>
          <Mail /> Email it to your client
        </h3>
        <label class="field">
          <span class="field_label">To</span>
          <input type="text" value={to} onInput={(e) => setTo(e.currentTarget.value)} placeholder="owner@vegacafe.com.au, manager@vegacafe.com.au" required />
          <span class="field_hint">Each person gets their own link, so Activity shows who opened it.</span>
        </label>
        <label class="field">
          <span class="field_label">Subject</span>
          <input value={subject} onInput={(e) => setSubject(e.currentTarget.value)} />
        </label>
        <label class="field">
          <span class="field_label">Message</span>
          <textarea rows={7} value={message} onInput={(e) => setMessage(e.currentTarget.value)} />
          <span class="field_hint">The email adds the cover photo, a button to the gallery, the password and your signature.</span>
        </label>
        {results && (
          <ul class="send_results">
            {results.map((r) => (
              <li key={r.to} data-ok={r.ok}>
                {r.ok ? "Sent to" : "Not sent to"} {r.to}
                {r.error && `: ${r.error}`}
              </li>
            ))}
          </ul>
        )}
        <div class="dialog_actions">
          <button
            type="button"
            class="button"
            onClick={async () => {
              try {
                await makeCover();
                const result = await api<{ html: string }>(`/api/admin/collections/${data.id}/email/preview`, { body: { subject, message } });
                setPreview(result.html);
              } catch (error) {
                toast(handleError(error), "bad");
              }
            }}
          >
            <Eye /> Preview
          </button>
          <button type="button" class="button" disabled={busy !== null} onClick={() => send(true)}>
            {busy === "test" ? "Sending…" : "Send me a test"}
          </button>
          <button type="submit" class="button" data-variant="primary" disabled={busy !== null || !to.trim()}>
            <Send /> {busy === "send" ? "Sending…" : data.status === "published" ? "Send" : "Publish and send"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
