// Every photo and video in one place, newest first, grouped by month: by the
// shoot date of the collection it's in, else the day it was uploaded. Each
// file shows once, however many collections use it.

import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { LibraryEntry, LibraryPage } from "../shared/types";
import { api } from "../ui/api";
import { formatDate, formatDuration, formatSize, plural } from "../ui/format";
import { Download, Image as ImageIcon, Info, Play } from "../ui/icons";
import { Lightbox } from "../ui/Lightbox";
import { toast } from "../ui/toast";
import { handleError } from "./App";
import { onLink } from "./router";

const monthName = (ym: string) => new Date(`${ym}-01T00:00:00`).toLocaleDateString("en-AU", { month: "long", year: "numeric" });

export function Library() {
  const [entries, setEntries] = useState<LibraryEntry[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [details, setDetails] = useState(() => matchMedia("(min-width: 64rem)").matches);
  const sentinel = useRef<HTMLDivElement>(null);
  const request = useRef(0);

  useEffect(() => {
    document.title = "Library · VeganBuzz Gallery";
  }, []);

  // Search as you type, a moment after you stop.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  const load = async (offset: number) => {
    const id = ++request.current;
    setLoading(true);
    try {
      const page = await api<LibraryPage>(`/api/admin/library?offset=${offset}${search ? `&q=${encodeURIComponent(search)}` : ""}`);
      if (id !== request.current) return; // A newer search has started.
      setEntries((before) => (offset === 0 ? page.entries : [...before, ...page.entries]));
      if (page.total !== null) setTotal(page.total);
      setMore(page.more);
    } catch (error) {
      toast(handleError(error), "bad");
    } finally {
      if (id === request.current) setLoading(false);
    }
  };

  useEffect(() => {
    setOpen(null);
    load(0);
  }, [search]);

  // The next page loads as you scroll near the end.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !more) return;
    const observer = new IntersectionObserver((seen) => seen[0]?.isIntersecting && !loading && load(entries.length), { rootMargin: "800px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [more, loading, entries.length]);

  const months = useMemo(() => {
    const groups: { month: string; start: number; entries: LibraryEntry[] }[] = [];
    entries.forEach((entry, index) => {
      const month = entry.day.slice(0, 7);
      const last = groups[groups.length - 1];
      if (last?.month === month) last.entries.push(entry);
      else groups.push({ month, start: index, entries: [entry] });
    });
    return groups;
  }, [entries]);

  const items = useMemo(() => entries.map((e) => e.item), [entries]);

  const download = (url: string) => {
    const a = document.createElement("a");
    a.href = url;
    a.download = "";
    document.body.append(a);
    a.click();
    a.remove();
  };

  return (
    <div class="page library">
      <div class="page_head">
        <h1>Library</h1>
        <input
          class="input page_search"
          type="search"
          placeholder="Search by file, collection or client"
          aria-label="Search the library"
          value={query}
          onInput={(e) => setQuery(e.currentTarget.value)}
        />
      </div>
      {total !== null && total > 0 && (
        <p class="library_total">
          {search ? `${plural(total, "match", "matches")} for “${search}”` : `${plural(total, "photo and video", "photos and videos")}, newest first`}
        </p>
      )}

      {!loading && entries.length === 0 && (
        <div class="empty">
          <ImageIcon />
          {search ? (
            <>
              <h2>Nothing matches “{search}”</h2>
              <p>Try part of a file name, a collection or a client.</p>
            </>
          ) : (
            <>
              <h2>Nothing here yet</h2>
              <p>The photos and videos you upload to any collection show up here, newest first.</p>
            </>
          )}
        </div>
      )}

      {months.map((group) => (
        <section key={group.month} class="library_month">
          <h2>
            {monthName(group.month)} <span>{group.entries.length}</span>
          </h2>
          <div class="library_grid">
            {group.entries.map((entry, i) => {
              const { item } = entry;
              // Rows keep the photos' shapes; very wide or tall ones are cropped a little.
              const ratio = Math.min(2.2, Math.max(0.6, item.width / item.height || 1.5));
              return (
                <button
                  key={item.assetId}
                  type="button"
                  class="library_tile"
                  style={{ "--r": ratio }}
                  onClick={() => setOpen(group.start + i)}
                  aria-label={`Open ${item.filename}`}
                >
                  {item.thumb ? <img src={item.thumb} alt="" loading="lazy" /> : <span class="grid_placeholder">{item.kind === "video" ? "Video" : "No preview"}</span>}
                  {item.kind === "video" && (
                    <span class="grid_badge library_badge">
                      <Play /> {formatDuration(item.duration)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      ))}

      {more && (
        <div ref={sentinel} class="library_more">
          <div class="spinner" />
        </div>
      )}
      {loading && entries.length === 0 && (
        <div class="center_page">
          <div class="spinner" />
        </div>
      )}

      {open !== null && entries[open] && (
        <Lightbox
          items={items}
          index={open}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
          caption={(item) =>
            [formatDate(entries[open]?.day), item.kind === "video" ? formatDuration(item.duration) : `${item.width} × ${item.height}`, formatSize(item.size)]
              .filter(Boolean)
              .join("  ·  ")
          }
          actions={(item) => (
            <>
              <button type="button" class="icon_button" aria-label="Details" data-active={details} onClick={() => setDetails(!details)}>
                <Info />
              </button>
              <button type="button" class="icon_button" aria-label="Download original" onClick={() => download(`/api/admin/items/${item.id}/download`)}>
                <Download />
              </button>
            </>
          )}
          side={
            details
              ? {
                  title: "Details",
                  onClose: () => setDetails(false),
                  body: () => {
                    const entry = entries[open];
                    const { item } = entry;
                    return (
                      <dl class="library_details">
                        <dt>File</dt>
                        <dd>{item.filename}</dd>
                        <dt>Date</dt>
                        <dd>{formatDate(entry.day)}</dd>
                        <dt>{item.kind === "video" ? "Length" : "Size"}</dt>
                        <dd>
                          {item.kind === "video" ? formatDuration(item.duration) : `${item.width} × ${item.height}`} · {formatSize(item.size)}
                        </dd>
                        <dt>{entry.collections.length === 1 ? "Collection" : "Collections"}</dt>
                        <dd>
                          <ul>
                            {entry.collections.map((c) => (
                              <li key={c.id}>
                                <a href={`/admin/collections/${c.id}?set=${c.setId}&item=${c.itemId}`} onClick={onLink}>
                                  {c.name}
                                </a>{" "}
                                <span class="pill" data-tone={c.kind === "proofing" ? "yellow" : "navy"}>
                                  {c.kind === "proofing" ? "Proofing" : "Delivery"}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </dd>
                      </dl>
                    );
                  },
                }
              : null
          }
        />
      )}
    </div>
  );
}
