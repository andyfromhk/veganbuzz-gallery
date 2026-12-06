// Every collection, newest first, and "New collection".

import { useEffect, useMemo, useState } from "preact/hooks";
import { slugify } from "../shared/slug";
import type { CollectionSummary, Kind } from "../shared/types";
import { api } from "../ui/api";
import { Dialog } from "../ui/Dialog";
import { formatDate, plural, timeAgo } from "../ui/format";
import { Eye, Image as ImageIcon, Plus } from "../ui/icons";
import { toast } from "../ui/toast";
import { handleError } from "./App";
import { navigate, onLink } from "./router";

type Filter = "all" | Kind | "draft" | "published";

export function Collections() {
  const [list, setList] = useState<CollectionSummary[] | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    api<{ collections: CollectionSummary[] }>("/api/admin/collections")
      .then((r) => setList(r.collections))
      .catch((e) => toast(handleError(e), "bad"));
  }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (list ?? []).filter((c) => {
      if (q && !`${c.name} ${c.clientName}`.toLowerCase().includes(q)) return false;
      if (filter === "proofing" || filter === "delivery") return c.kind === filter;
      if (filter === "draft" || filter === "published") return c.status === filter;
      return true;
    });
  }, [list, query, filter]);

  const filters: [Filter, string][] = [
    ["all", "All"],
    ["proofing", "Proofing"],
    ["delivery", "Delivery"],
    ["draft", "Drafts"],
    ["published", "Published"],
  ];

  return (
    <div class="page">
      <div class="page_head">
        <h1>Collections</h1>
        <input class="input page_search" type="search" placeholder="Search by name or client" aria-label="Search collections" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
        <button class="button" data-variant="accent" type="button" onClick={() => setCreating(true)}>
          <Plus /> New collection
        </button>
      </div>
      <div class="chips" role="group" aria-label="Show">
        {filters.map(([key, label]) => (
          <button key={key} type="button" class="chip" aria-pressed={filter === key} onClick={() => setFilter(key)}>
            {label}
          </button>
        ))}
      </div>
      {list === null ? (
        <div class="center_page">
          <div class="spinner" />
        </div>
      ) : list.length === 0 ? (
        <div class="empty">
          <ImageIcon />
          <h2>Your first collection</h2>
          <p>A collection is one shoot for one client: photos and videos in sets, behind a password, ready to proof or deliver.</p>
          <button class="button" data-variant="accent" type="button" onClick={() => setCreating(true)}>
            <Plus /> New collection
          </button>
        </div>
      ) : (
        <ul class="cards">
          {shown.map((c) => (
            <li key={c.id}>
              <a class="card" href={`/admin/collections/${c.id}`} onClick={onLink}>
                <span class="card_cover">
                  {c.cover ? <img src={c.cover} alt="" loading="lazy" style={{ objectPosition: `${c.coverX}% ${c.coverY}%` }} /> : <ImageIcon />}
                </span>
                <span class="card_body">
                  <span class="card_title">{c.name}</span>
                  <span class="card_meta">
                    <span class="pill" data-tone={c.status === "published" ? "good" : "muted"}>
                      {c.status === "published" ? "Published" : "Draft"}
                    </span>
                    <span class="pill" data-tone={c.kind === "proofing" ? "yellow" : "navy"}>
                      {c.kind === "proofing" ? "Proofing" : "Delivery"}
                    </span>
                    <span>{plural(c.count, "item")}</span>
                    {c.eventDate && <span>{formatDate(c.eventDate, "short")}</span>}
                  </span>
                  {c.lastViewedAt && (
                    <span class="card_seen">
                      <Eye /> Opened {timeAgo(c.lastViewedAt)}
                    </span>
                  )}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {creating && <NewCollection onClose={() => setCreating(false)} />}
    </div>
  );
}

function NewCollection({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [clientName, setClientName] = useState("");
  const [clientEmail, setClientEmail] = useState("");
  const [eventDate, setEventDate] = useState(new Date().toISOString().slice(0, 10));
  const [kind, setKind] = useState<Kind>("proofing");
  const [busy, setBusy] = useState(false);
  const password = slugify(clientName || name);

  return (
    <Dialog title="New collection" onClose={onClose}>
      <form
        class="form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            const { id } = await api<{ id: string }>("/api/admin/collections", { body: { name, clientName, clientEmail, eventDate, kind } });
            navigate(`/admin/collections/${id}`);
          } catch (error) {
            toast(handleError(error), "bad");
            setBusy(false);
          }
        }}
      >
        <label class="field">
          <span class="field_label">Client</span>
          <input
            value={clientName}
            onInput={(e) => {
              const value = e.currentTarget.value;
              if (!name || name === autoName(clientName, eventDate)) setName(autoName(value, eventDate));
              setClientName(value);
            }}
            placeholder="Vega Cafe"
            autoFocus
            required
          />
        </label>
        <label class="field">
          <span class="field_label">Collection name</span>
          <input value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder="2026 May Vega Cafe" required />
          <span class="field_hint">What your client sees at the top of the gallery.</span>
        </label>
        <div class="form_row">
          <label class="field">
            <span class="field_label">Shoot date</span>
            <input
              type="date"
              value={eventDate}
              onInput={(e) => {
                const value = e.currentTarget.value;
                if (name === autoName(clientName, eventDate)) setName(autoName(clientName, value));
                setEventDate(value);
              }}
            />
          </label>
          <label class="field">
            <span class="field_label">Client email</span>
            <input type="email" value={clientEmail} onInput={(e) => setClientEmail(e.currentTarget.value)} placeholder="owner@vegacafe.com.au" />
          </label>
        </div>
        <fieldset class="field">
          <legend class="field_label">Type</legend>
          <div class="kind_choice">
            <label class="kind_option" data-checked={kind === "proofing"}>
              <input type="radio" name="kind" checked={kind === "proofing"} onChange={() => setKind("proofing")} />
              <strong>Proofing</strong>
              <span>Watermarked. The client hearts their favourites and comments. No downloads.</span>
            </label>
            <label class="kind_option" data-checked={kind === "delivery"}>
              <input type="radio" name="kind" checked={kind === "delivery"} onChange={() => setKind("delivery")} />
              <strong>Final delivery</strong>
              <span>The finished files, no watermark, with "Download all".</span>
            </label>
          </div>
        </fieldset>
        <p class="field_hint">
          Password: <code>{password || "…"}</code> (you can change it later). It starts as a draft: nobody else can see it until you share it.
        </p>
        <div class="dialog_actions">
          <button type="button" class="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" class="button" data-variant="primary" disabled={busy || !name.trim()}>
            {busy ? "Creating…" : "Create collection"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** "2026 May Vega Cafe", like your Pixieset collections. */
function autoName(client: string, date: string): string {
  if (!client.trim()) return "";
  const d = date ? new Date(`${date}T12:00:00`) : new Date();
  return `${d.getFullYear()} ${d.toLocaleDateString("en-AU", { month: "long" })} ${client.trim()}`;
}
