// A collection's photos and videos: upload, reorder, move between sets, see
// favourites and comments, and make a delivery collection from favourites.

import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { CollectionDetail, Comment, Item } from "../shared/types";
import { api } from "../ui/api";
import { Comments } from "../ui/Comments";
import { Dialog } from "../ui/Dialog";
import { formatDuration, formatSize, plural } from "../ui/format";
import { Chat, Check, Copy, Download, Heart, Image as ImageIcon, More, Play, Plus, Star, Trash, Upload, Video } from "../ui/icons";
import { Lightbox } from "../ui/Lightbox";
import { toast } from "../ui/toast";
import { handleError } from "./App";
import { navigate } from "./router";
import { kindOf, uploader } from "./uploader";

export type View = { type: "set"; id: string } | { type: "favourites" } | { type: "comments" };

interface Props {
  data: CollectionDetail;
  setData: (update: (d: CollectionDetail) => CollectionDetail) => void;
  view: View;
  openItemId: string | null;
  onOpenItem: (id: string | null) => void;
  patch: (change: Partial<CollectionDetail>) => Promise<void>;
}

const isVideoSet = (name: string) => /video|clip|reel|film|motion/i.test(name);
const baseName = (name: string) => name.replace(/\.[^.]+$/, "").toLowerCase();
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });

export function MediaView({ data, setData, view, openItemId, onOpenItem, patch }: Props) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [visitorFilter, setVisitorFilter] = useState<string>("all");
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null);
  const [fileDrag, setFileDrag] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [matching, setMatching] = useState<{ files: File[]; matches: Map<File, Item> } | null>(null);
  const [deriving, setDeriving] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<Item | null>(null);
  const lastClicked = useRef<string | null>(null);

  const visitorName = useMemo(() => new Map(data.visitors.map((v) => [v.id, v.name || v.email || "Guest"])), [data.visitors]);
  const setName = useMemo(() => new Map(data.sets.map((s) => [s.id, s.name])), [data.sets]);
  const currentSet = view.type === "set" ? data.sets.find((s) => s.id === view.id) : undefined;

  const items = useMemo(() => {
    if (view.type === "set") return data.items.filter((i) => i.setId === view.id);
    if (view.type === "comments") return data.items.filter((i) => i.comments > 0);
    return data.items.filter((i) => (i.favouritedBy?.length ?? 0) > 0 && (visitorFilter === "all" || i.favouritedBy!.includes(visitorFilter)));
  }, [data.items, view, visitorFilter]);

  useEffect(() => setSelected(new Set()), [view.type, view.type === "set" ? view.id : ""]);
  useEffect(() => {
    const close = () => setMenu(null);
    addEventListener("click", close);
    return () => removeEventListener("click", close);
  }, []);

  const openIndex = openItemId ? items.findIndex((i) => i.id === openItemId) : -1;

  // ---------- Uploading ----------

  const queue = (files: File[], replace: Map<File, Item>) => {
    const unsupported = files.filter((f) => !kindOf(f));
    if (unsupported.length) toast(`Skipped ${plural(unsupported.length, "file")} that ${unsupported.length === 1 ? "isn't a photo or video" : "aren't photos or videos"}.`, "bad");
    const usable = files.filter((f) => kindOf(f)).sort((a, b) => byName(a, b));
    if (!usable.length) return;
    const fallback = currentSet ?? data.sets[0];
    const videoSet = currentSet && isVideoSet(currentSet.name) ? currentSet : (data.sets.find((s) => isVideoSet(s.name)) ?? fallback);
    const photoSet = currentSet && !isVideoSet(currentSet.name) ? currentSet : (data.sets.find((s) => !isVideoSet(s.name)) ?? fallback);
    const base = Date.now();
    const counts = new Map<string, number>();
    uploader.add(
      usable.map((file, i) => {
        const kind = kindOf(file)!;
        const target = replace.get(file);
        const set = kind === "video" ? videoSet : photoSet;
        if (!target) counts.set(set.name, (counts.get(set.name) ?? 0) + 1);
        return { file, kind, collectionId: data.id, setId: target?.setId ?? set.id, position: base + i, replaceItemId: target?.id };
      }),
    );
    const parts = [...counts].map(([name, n]) => `${n} to ${name}`);
    if (replace.size) parts.push(`${replace.size} replacing photos with the same name`);
    toast(`Uploading ${parts.join(", ")}`);
  };

  const addFiles = (list: FileList | File[]) => {
    const files = [...list];
    if (!files.length) return;
    const byBase = new Map(data.items.map((i) => [baseName(i.filename), i]));
    const matches = new Map<File, Item>();
    for (const f of files) {
      const hit = byBase.get(baseName(f.name));
      if (hit) matches.set(f, hit);
    }
    if (matches.size) setMatching({ files, matches });
    else queue(files, new Map());
  };

  // ---------- Changing items ----------

  const saveOrder = async (setId: string, ids: string[]) => {
    try {
      await api(`/api/admin/sets/${setId}/order`, { method: "PUT", body: { ids } });
    } catch (error) {
      toast(handleError(error), "bad");
    }
  };

  const reorder = (moving: string[], targetId: string, after: boolean) => {
    if (view.type !== "set" || moving.includes(targetId)) return;
    const inSet = items.filter((i) => !moving.includes(i.id));
    const at = inSet.findIndex((i) => i.id === targetId) + (after ? 1 : 0);
    const moved = items.filter((i) => moving.includes(i.id));
    const next = [...inSet.slice(0, at), ...moved, ...inSet.slice(at)];
    const order = new Map(next.map((i, n) => [i.id, n]));
    setData((d) => ({
      ...d,
      items: [...d.items].sort((a, b) => (a.setId === view.id && b.setId === view.id ? order.get(a.id)! - order.get(b.id)! : 0)),
    }));
    saveOrder(view.id, next.map((i) => i.id));
  };

  const sortSet = (how: "az" | "za" | "oldest" | "newest") => {
    if (view.type !== "set") return;
    const sorted = [...items].sort((a, b) => {
      if (how === "az") return byName({ name: a.filename }, { name: b.filename });
      if (how === "za") return byName({ name: b.filename }, { name: a.filename });
      const t = (a.createdAt ?? "").localeCompare(b.createdAt ?? "");
      return how === "oldest" ? t : -t;
    });
    const order = new Map(sorted.map((i, n) => [i.id, n]));
    setData((d) => ({ ...d, items: [...d.items].sort((a, b) => (a.setId === view.id && b.setId === view.id ? order.get(a.id)! - order.get(b.id)! : 0)) }));
    saveOrder(view.id, sorted.map((i) => i.id));
    toast("Sorted");
  };

  const move = async (ids: string[], setId: string) => {
    try {
      await api("/api/admin/items/move", { body: { ids, setId } });
      setData((d) => {
        const moved = d.items.filter((i) => ids.includes(i.id)).map((i) => ({ ...i, setId }));
        const rest = d.items.filter((i) => !ids.includes(i.id));
        const items = [...rest, ...moved];
        return { ...d, items, sets: d.sets.map((s) => ({ ...s, count: items.filter((i) => i.setId === s.id).length })) };
      });
      setSelected(new Set());
      toast(`Moved ${plural(ids.length, "item")} to ${setName.get(setId)}`);
    } catch (error) {
      toast(handleError(error), "bad");
    }
  };

  const remove = async (ids: string[]) => {
    if (!confirm(`Delete ${plural(ids.length, "item")}? Favourites and comments on ${ids.length === 1 ? "it" : "them"} go too.`)) return;
    try {
      await api("/api/admin/items/delete", { body: { ids } });
      setData((d) => {
        const items = d.items.filter((i) => !ids.includes(i.id));
        return {
          ...d,
          items,
          coverItemId: d.coverItemId && ids.includes(d.coverItemId) ? null : d.coverItemId,
          sets: d.sets.map((s) => ({ ...s, count: items.filter((i) => i.setId === s.id).length })),
        };
      });
      setSelected(new Set());
      onOpenItem(null);
      toast(`Deleted ${plural(ids.length, "item")}`);
    } catch (error) {
      toast(handleError(error), "bad");
    }
  };

  const setCover = async (item: Item) => {
    await patch({ coverItemId: item.id, coverX: 50, coverY: 50 });
    toast("Cover photo set. Fine-tune its focus point in Settings.");
  };

  const download = (url: string) => {
    const a = document.createElement("a");
    a.href = url;
    a.download = "";
    document.body.append(a);
    a.click();
    a.remove();
  };

  const toggleSelect = (id: string, e: MouseEvent) => {
    const next = new Set(selected);
    if (e.shiftKey && lastClicked.current) {
      const a = items.findIndex((i) => i.id === lastClicked.current);
      const b = items.findIndex((i) => i.id === id);
      for (let n = Math.min(a, b); n <= Math.max(a, b); n++) next.add(items[n].id);
    } else if (next.has(id)) next.delete(id);
    else next.add(id);
    lastClicked.current = id;
    setSelected(next);
  };

  const favouriteNames = (item: Item) => (item.favouritedBy ?? []).map((v) => visitorName.get(v) ?? "Guest");

  const copyFilenames = async () => {
    const names = items.map((i) => i.filename).join("\n");
    await navigator.clipboard.writeText(names);
    toast(`Copied ${plural(items.length, "file name")}`);
  };

  // ---------- Rendering ----------

  const title = view.type === "set" ? (currentSet?.name ?? "") : view.type === "favourites" ? "Favourites" : "With comments";
  const selection = [...selected];

  return (
    <section
      class="media"
      onDragOver={(e) => {
        if (e.dataTransfer?.types.includes("Files")) {
          e.preventDefault();
          setFileDrag(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target || !(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setFileDrag(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer?.files.length) return;
        e.preventDefault();
        setFileDrag(false);
        addFiles(e.dataTransfer.files);
      }}
    >
      <div class="media_head">
        <div>
          <h2>{title}</h2>
          <p class="media_count">{plural(items.length, "item")}</p>
        </div>
        {view.type === "favourites" && (
          <label class="media_visitor">
            <span class="sr-only">Whose favourites</span>
            <select class="input" value={visitorFilter} onChange={(e) => setVisitorFilter(e.currentTarget.value)}>
              <option value="all">Everyone's favourites</option>
              {data.visitors
                .filter((v) => v.favourites > 0)
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name || v.email || "Guest"} ({v.favourites})
                  </option>
                ))}
            </select>
          </label>
        )}
        <div class="media_tools">
          {view.type === "favourites" && items.length > 0 && (
            <>
              <button type="button" class="button" data-size="small" onClick={copyFilenames} title="For finding them in Lightroom">
                <Copy /> Copy file names
              </button>
              <button type="button" class="button" data-size="small" onClick={() => download(`/api/admin/collections/${data.id}/zip?favourites=${visitorFilter}`)}>
                <Download /> Download
              </button>
              <button type="button" class="button" data-variant="accent" data-size="small" onClick={() => setDeriving(true)}>
                <Star /> Create delivery collection
              </button>
            </>
          )}
          {view.type === "set" && (
            <>
              <label class="media_sort">
                <span class="sr-only">Sort</span>
                <select
                  class="input"
                  value=""
                  onChange={(e) => {
                    const value = e.currentTarget.value as "az";
                    e.currentTarget.value = "";
                    if (value) sortSet(value);
                  }}
                >
                  <option value="">Sort…</option>
                  <option value="az">By file name, A to Z</option>
                  <option value="za">By file name, Z to A</option>
                  <option value="oldest">Oldest upload first</option>
                  <option value="newest">Newest upload first</option>
                </select>
              </label>
              <button type="button" class="button" data-variant="primary" onClick={() => fileInput.current?.click()}>
                <Upload /> Add media
              </button>
            </>
          )}
        </div>
        <input
          ref={fileInput}
          type="file"
          multiple
          accept="image/*,video/*,.heic,.heif,.mov,.mp4"
          hidden
          onChange={(e) => {
            addFiles(e.currentTarget.files ?? []);
            e.currentTarget.value = "";
          }}
        />
        <input
          ref={replaceInput}
          type="file"
          accept="image/*,video/*,.heic,.heif,.mov,.mp4"
          hidden
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            const target = replaceTarget.current;
            e.currentTarget.value = "";
            if (file && target) queue([file], new Map([[file, target]]));
          }}
        />
      </div>

      {selection.length > 0 && (
        <div class="selection_bar" role="toolbar" aria-label="Selected items">
          <strong>{plural(selection.length, "selected", "selected")}</strong>
          <label>
            <span class="sr-only">Move to set</span>
            <select
              class="input"
              value=""
              onChange={(e) => {
                const setId = e.currentTarget.value;
                e.currentTarget.value = "";
                if (setId) move(selection, setId);
              }}
            >
              <option value="">Move to…</option>
              {data.sets.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <button type="button" class="button" data-size="small" onClick={() => setDeriving(true)}>
            <Plus /> New collection from these
          </button>
          <button type="button" class="button" data-size="small" data-variant="danger" onClick={() => remove(selection)}>
            <Trash /> Delete
          </button>
          <button type="button" class="button" data-size="small" data-variant="ghost" onClick={() => setSelected(new Set(items.map((i) => i.id)))}>
            Select all
          </button>
          <button type="button" class="button" data-size="small" data-variant="ghost" onClick={() => setSelected(new Set())}>
            Clear
          </button>
        </div>
      )}

      {items.length === 0 ? (
        <div class="empty media_empty">
          {view.type === "set" ? (
            <>
              <Upload />
              <h2>Drop photos and videos here</h2>
              <p>
                Or{" "}
                <button type="button" class="link_button" onClick={() => fileInput.current?.click()}>
                  choose files
                </button>
                . Photos go to the photo set and videos to the video set. Big videos are fine: they go up in parts.
              </p>
            </>
          ) : view.type === "favourites" ? (
            <>
              <Heart />
              <h2>No favourites yet</h2>
              <p>When your client hearts photos, they show here, with who picked them.</p>
            </>
          ) : (
            <>
              <Chat />
              <h2>No comments yet</h2>
              <p>Photos your client comments on show here.</p>
            </>
          )}
        </div>
      ) : (
        <ul class="grid" aria-label={title}>
          {items.map((item) => {
            const isSelected = selected.has(item.id);
            const favs = item.favouritedBy?.length ?? 0;
            return (
              <li
                key={item.id}
                class="grid_item"
                data-selected={isSelected}
                data-drop={dropAt?.id === item.id ? (dropAt.after ? "after" : "before") : undefined}
                data-dragging={dragId === item.id || (dragId && selected.has(dragId) && isSelected) ? "" : undefined}
                draggable={view.type === "set"}
                onDragStart={(e) => {
                  setDragId(item.id);
                  const ids = selected.has(item.id) ? selection : [item.id];
                  e.dataTransfer!.setData("application/x-vb-items", JSON.stringify(ids));
                  e.dataTransfer!.effectAllowed = "move";
                }}
                onDragEnd={() => {
                  setDragId(null);
                  setDropAt(null);
                }}
                onDragOver={(e) => {
                  if (!dragId) return;
                  e.preventDefault();
                  const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setDropAt({ id: item.id, after: e.clientX > box.left + box.width / 2 });
                }}
                onDrop={(e) => {
                  if (!dragId) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const ids = JSON.parse(e.dataTransfer!.getData("application/x-vb-items") || "[]") as string[];
                  if (ids.length && dropAt) reorder(ids, dropAt.id, dropAt.after);
                  setDragId(null);
                  setDropAt(null);
                }}
              >
                <div class="grid_tile">
                  <button
                    type="button"
                    class="grid_open"
                    onClick={(e) => {
                      if (selection.length || e.shiftKey || e.metaKey || e.ctrlKey) toggleSelect(item.id, e);
                      else onOpenItem(item.id);
                    }}
                    aria-label={`Open ${item.filename}`}
                  >
                    {item.thumb ? (
                      <img src={item.thumb} alt="" loading="lazy" decoding="async" draggable={false} />
                    ) : (
                      <span class="grid_placeholder">
                        {item.kind === "video" ? <Video /> : <ImageIcon />}
                        <span>No preview</span>
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    class="grid_check"
                    role="checkbox"
                    aria-checked={isSelected}
                    aria-label={`Select ${item.filename}`}
                    onClick={(e) => toggleSelect(item.id, e)}
                  >
                    {isSelected && <Check />}
                  </button>
                  <div class="grid_menu_wrap">
                    <button
                      type="button"
                      class="grid_menu_button"
                      aria-label="More"
                      aria-expanded={menu === item.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenu(menu === item.id ? null : item.id);
                      }}
                    >
                      <More />
                    </button>
                    {menu === item.id && (
                      <div class="menu" role="menu" onClick={(e) => e.stopPropagation()}>
                        <button role="menuitem" type="button" onClick={() => (setMenu(null), setCover(item))}>
                          <Star /> Set as cover
                        </button>
                        <button
                          role="menuitem"
                          type="button"
                          onClick={() => {
                            setMenu(null);
                            replaceTarget.current = item;
                            replaceInput.current?.click();
                          }}
                        >
                          <Upload /> Replace with new version
                        </button>
                        <button role="menuitem" type="button" onClick={() => (setMenu(null), download(`/api/admin/items/${item.id}/download`))}>
                          <Download /> Download original
                        </button>
                        <button role="menuitem" type="button" onClick={() => (setMenu(null), remove([item.id]))} data-tone="bad">
                          <Trash /> Delete
                        </button>
                      </div>
                    )}
                  </div>
                  <div class="grid_badges">
                    {data.coverItemId === item.id && <span class="grid_badge">Cover</span>}
                    {item.kind === "video" && (
                      <span class="grid_badge">
                        <Play /> {formatDuration(item.duration)}
                      </span>
                    )}
                    {favs > 0 && (
                      <span class="grid_badge" data-tone="yellow" title={`Favourited by ${favouriteNames(item).join(", ")}`}>
                        <Heart filled /> {favs}
                      </span>
                    )}
                    {item.comments > 0 && (
                      <span class="grid_badge" title={`${item.comments} comments`}>
                        <Chat /> {item.comments}
                      </span>
                    )}
                  </div>
                </div>
                <p class="grid_name" title={item.filename}>
                  {view.type !== "set" && <span class="grid_set">{setName.get(item.setId)} · </span>}
                  {item.filename}
                </p>
              </li>
            );
          })}
        </ul>
      )}

      {fileDrag && (
        <div class="dropzone" aria-hidden="true">
          <Upload />
          <p>Drop to upload{currentSet ? ` to ${currentSet.name}` : ""}</p>
        </div>
      )}

      {openIndex >= 0 && (
        <Lightbox
          items={items}
          index={openIndex}
          onIndex={(i) => onOpenItem(items[i].id)}
          onClose={() => {
            onOpenItem(null);
            setCommentsOpen(false);
          }}
          caption={(item) => {
            const names = favouriteNames(item);
            return [formatSize(item.size), item.kind === "video" ? formatDuration(item.duration) : `${item.width} × ${item.height}`, names.length ? `♥ ${names.join(", ")}` : ""]
              .filter(Boolean)
              .join("  ·  ");
          }}
          actions={(item) => (
            <>
              <button type="button" class="icon_button" aria-label="Set as cover" title="Set as cover" data-active={data.coverItemId === item.id} onClick={() => setCover(item)}>
                <Star filled={data.coverItemId === item.id} />
              </button>
              <button type="button" class="icon_button lightbox_comments" aria-label="Comments" data-active={commentsOpen} onClick={() => setCommentsOpen(!commentsOpen)}>
                <Chat />
                {item.comments > 0 && <span class="badge">{item.comments}</span>}
              </button>
              <button type="button" class="icon_button" aria-label="Download original" onClick={() => download(`/api/admin/items/${item.id}/download`)}>
                <Download />
              </button>
            </>
          )}
          side={
            commentsOpen
              ? {
                  title: "Comments",
                  onClose: () => setCommentsOpen(false),
                  body: (item) => (
                    <Comments
                      itemId={item.id}
                      load={() => api<{ comments: Comment[] }>(`/api/admin/items/${item.id}/comments`).then((r) => r.comments)}
                      post={(body) => api<{ comment: Comment }>(`/api/admin/items/${item.id}/comments`, { body: { body } }).then((r) => r.comment)}
                      remove={(c) => api(`/api/admin/comments/${c.id}`, { method: "DELETE" }).then(() => {})}
                      onCount={(count) => setData((d) => ({ ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, comments: count } : i)) }))}
                      placeholder="Reply to your client…"
                    />
                  ),
                }
              : null
          }
        />
      )}

      {matching && (
        <Dialog title="Replace photos with the same name?" onClose={() => setMatching(null)}>
          <p>
            {plural(matching.matches.size, "file")} {matching.matches.size === 1 ? "has" : "have"} the same name as{" "}
            {matching.matches.size === 1 ? "one" : "ones"} already in this collection (ignoring the extension), like <strong>{[...matching.matches.keys()][0].name}</strong>.
          </p>
          <p class="field_hint">Replacing keeps each photo's place, favourites and comments: handy for delivering edited versions of the client's picks.</p>
          <div class="dialog_actions">
            <button
              type="button"
              class="button"
              onClick={() => {
                queue(matching.files, new Map());
                setMatching(null);
              }}
            >
              Add them as new
            </button>
            <button
              type="button"
              class="button"
              data-variant="primary"
              onClick={() => {
                queue(matching.files, matching.matches);
                setMatching(null);
              }}
            >
              Replace {matching.matches.size === 1 ? "it" : "them"}
            </button>
          </div>
        </Dialog>
      )}

      {deriving && (
        <DeriveDialog
          data={data}
          itemIds={selection.length ? selection : null}
          visitorId={view.type === "favourites" && visitorFilter !== "all" ? visitorFilter : null}
          count={selection.length || items.length}
          onClose={() => setDeriving(false)}
        />
      )}
    </section>
  );
}

function DeriveDialog(props: { data: CollectionDetail; itemIds: string[] | null; visitorId: string | null; count: number; onClose: () => void }) {
  const { data } = props;
  const [name, setName] = useState(`${data.name} - Final`);
  const [kind, setKind] = useState<"delivery" | "proofing">("delivery");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={props.itemIds ? "New collection from the selected items" : "Create a delivery collection"} onClose={props.onClose}>
      <p>
        A new collection with {props.itemIds ? `these ${plural(props.count, "item")}` : `the ${plural(props.count, "favourite")}`}, in the same sets and order. Same client,
        email and password. Nothing is copied in storage, so it's instant.
      </p>
      <label class="field">
        <span class="field_label">Name</span>
        <input value={name} onInput={(e) => setName(e.currentTarget.value)} />
      </label>
      <label class="field">
        <span class="field_label">Type</span>
        <select value={kind} onChange={(e) => setKind(e.currentTarget.value as "delivery")}>
          <option value="delivery">Final delivery: no watermark, downloads on</option>
          <option value="proofing">Proofing: watermarked, favourites on</option>
        </select>
      </label>
      <p class="field_hint">Next, upload your edited files there: ones with the same names replace the proofs, keeping their order.</p>
      <div class="dialog_actions">
        <button type="button" class="button" onClick={props.onClose}>
          Cancel
        </button>
        <button
          type="button"
          class="button"
          data-variant="primary"
          disabled={busy || !name.trim()}
          onClick={async () => {
            setBusy(true);
            try {
              const result = await api<{ id: string; count: number }>(`/api/admin/collections/${data.id}/derive`, {
                body: { name, kind, itemIds: props.itemIds, visitorId: props.visitorId },
              });
              toast(`Created with ${plural(result.count, "item")}`);
              navigate(`/admin/collections/${result.id}`);
            } catch (error) {
              toast(handleError(error), "bad");
              setBusy(false);
            }
          }}
        >
          {busy ? "Creating…" : "Create collection"}
        </button>
      </div>
    </Dialog>
  );
}
