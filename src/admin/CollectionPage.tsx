// One collection: its header (status, preview, share), the sidebar (sets,
// settings sections, activity) and the main area.

import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { CollectionDetail, GallerySet } from "../shared/types";
import { api } from "../ui/api";
import { formatDate, plural } from "../ui/format";
import { Activity, ArrowLeft, Chat, Eye, Gear, Grip, Heart, Image as ImageIcon, Plus, Send, Trash } from "../ui/icons";
import { toast } from "../ui/toast";
import { ActivityView } from "./ActivityView";
import { handleError } from "./App";
import { MediaView, type View } from "./MediaView";
import { navigate, onLink, useLocation } from "./router";
import { SettingsForm } from "./SettingsForm";
import { ShareDialog } from "./ShareDialog";
import { uploader } from "./uploader";

type Tab = "media" | "settings" | "activity";

export function CollectionPage({ id }: { id: string }) {
  const [data, setDataState] = useState<CollectionDetail | null>(null);
  const [sharing, setSharing] = useState(false);
  const url = useLocation();
  const tab = (url.searchParams.get("tab") as Tab) || "media";
  const filter = url.searchParams.get("filter");
  const setParam = url.searchParams.get("set");
  const itemParam = url.searchParams.get("item");

  const setData = (update: (d: CollectionDetail) => CollectionDetail) => setDataState((d) => (d ? update(d) : d));

  const load = async () => {
    try {
      const detail = await api<CollectionDetail>(`/api/admin/collections/${id}`);
      setDataState(detail);
      document.title = `${detail.name} · VeganBuzz Gallery`;
    } catch (error) {
      toast(handleError(error), "bad");
    }
  };

  useEffect(() => {
    load();
  }, [id]);

  // Finished uploads appear straight away.
  useEffect(
    () =>
      uploader.onItem((item, task) => {
        if (task.collectionId !== id) return;
        setData((d) => {
          const exists = d.items.some((i) => i.id === item.id);
          const items = exists ? d.items.map((i) => (i.id === item.id ? { ...item, favouritedBy: i.favouritedBy, comments: i.comments } : i)) : [...d.items, item];
          return { ...d, items, sets: d.sets.map((s) => ({ ...s, count: items.filter((i) => i.setId === s.id).length })) };
        });
      }) as () => void,
    [id],
  );

  // The sidebar sits right under the header and reaches the bottom of the
  // window: both need the header's real height, which changes with its content.
  const rootRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    const head = headRef.current;
    if (!root || !head) return;
    const update = () => root.style.setProperty("--head-h", `${head.getBoundingClientRect().height}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(head);
    return () => observer.disconnect();
  }, [Boolean(data)]);

  const go = (params: Record<string, string | null>) => {
    const next = new URL(location.href);
    for (const [k, v] of Object.entries(params)) {
      if (v === null) next.searchParams.delete(k);
      else next.searchParams.set(k, v);
    }
    navigate(next.pathname + next.search, true);
  };

  if (!data) {
    return (
      <div class="center_page">
        <div class="spinner" />
      </div>
    );
  }

  const patch = async (change: Partial<CollectionDetail>) => {
    const before = data;
    setDataState({ ...data, ...change });
    try {
      await api(`/api/admin/collections/${data.id}`, { method: "PATCH", body: change });
    } catch (error) {
      setDataState(before);
      toast(handleError(error), "bad");
      throw error;
    }
  };

  const view: View =
    filter === "favourites" ? { type: "favourites" } : filter === "comments" ? { type: "comments" } : { type: "set", id: data.sets.find((s) => s.id === setParam)?.id ?? data.sets[0]?.id ?? "" };
  const favouriteCount = data.items.filter((i) => (i.favouritedBy?.length ?? 0) > 0).length;
  const commentCount = data.items.filter((i) => i.comments > 0).length;
  const cover = data.items.find((i) => i.id === data.coverItemId && i.thumb) ?? data.items.find((i) => i.thumb && i.kind === "image") ?? data.items.find((i) => i.thumb);

  return (
    <div class="collection" ref={rootRef}>
      <header class="collection_head" ref={headRef}>
        <a class="icon_button" href="/admin" onClick={onLink} aria-label="Back to collections">
          <ArrowLeft />
        </a>
        <div class="collection_title">
          <h1>{data.name}</h1>
          <p>
            {[data.clientName, formatDate(data.eventDate)].filter(Boolean).join(" · ")}
            {data.sourceId && (
              <>
                {" · "}
                <a href={`/admin/collections/${data.sourceId}`} onClick={onLink}>
                  from proofing
                </a>
              </>
            )}
          </p>
        </div>
        <label class="status_select" data-status={data.status}>
          <span class="sr-only">Status</span>
          {/* The pill is as wide as this text; the menu sits invisibly on top. */}
          <span aria-hidden="true">{data.status === "published" ? "Published" : "Draft: only you"}</span>
          <select value={data.status} onChange={(e) => patch({ status: e.currentTarget.value as "draft" }).catch(() => {})}>
            <option value="draft">Draft: only you</option>
            <option value="published">Published</option>
          </select>
        </label>
        <span class="pill" data-tone={data.kind === "proofing" ? "yellow" : "navy"}>
          {data.kind === "proofing" ? "Proofing" : "Delivery"}
        </span>
        <div class="collection_actions">
          <a class="button" href={`/${data.slug}`} target="_blank" rel="noopener">
            <Eye /> Preview
          </a>
          <button type="button" class="button" data-variant="accent" onClick={() => setSharing(true)}>
            <Send /> Share
          </button>
        </div>
      </header>

      <div class="collection_body">
        <aside class="side">
          <div class="side_cover">
            {cover?.thumb ? <img src={cover.thumb} alt="" style={{ objectPosition: `${data.coverX}% ${data.coverY}%` }} /> : <ImageIcon />}
          </div>
          <nav class="side_tabs" aria-label="Collection">
            <button type="button" aria-current={tab === "media" ? "page" : undefined} onClick={() => go({ tab: null })} title="Photos and videos">
              <ImageIcon />
              <span>Media</span>
            </button>
            <button type="button" aria-current={tab === "settings" ? "page" : undefined} onClick={() => go({ tab: "settings", item: null })} title="Settings">
              <Gear />
              <span>Settings</span>
            </button>
            <button type="button" aria-current={tab === "activity" ? "page" : undefined} onClick={() => go({ tab: "activity", item: null })} title="Activity">
              <Activity />
              <span>Activity</span>
            </button>
          </nav>
          {tab === "media" && (
            <SetList
              data={data}
              setData={setData}
              view={view}
              favouriteCount={favouriteCount}
              commentCount={commentCount}
              onView={(v) => go(v.type === "set" ? { set: v.id, filter: null, item: null } : { filter: v.type, set: null, item: null })}
            />
          )}
          {tab === "settings" && (
            <nav class="side_links" aria-label="Settings sections">
              {[
                ["general", "General"],
                ["privacy", "Privacy"],
                ["features", "Client features"],
                ["cover", "Cover"],
                ["danger", "Delete"],
              ].map(([anchor, label]) => (
                <a key={anchor} href={`#${anchor}`} onClick={(e) => (e.preventDefault(), document.getElementById(anchor)?.scrollIntoView({ behavior: "smooth" }))}>
                  {label}
                </a>
              ))}
            </nav>
          )}
          {tab === "activity" && (
            <div class="side_note">
              <p>Who opened the gallery, what they downloaded, favourited and said, and the emails you've sent.</p>
              <p class="field_hint">{plural(data.visitors.length, "person", "people")} so far.</p>
            </div>
          )}
        </aside>
        <div class="collection_main">
          {tab === "media" && <MediaView data={data} setData={setData} view={view} openItemId={itemParam} onOpenItem={(item) => go({ item })} patch={patch} />}
          {tab === "settings" && <SettingsForm data={data} patch={patch} />}
          {tab === "activity" && <ActivityView data={data} />}
        </div>
      </div>
      {sharing && <ShareDialog data={data} patch={patch} onClose={() => setSharing(false)} />}
    </div>
  );
}

function SetList(props: {
  data: CollectionDetail;
  setData: (update: (d: CollectionDetail) => CollectionDetail) => void;
  view: View;
  favouriteCount: number;
  commentCount: number;
  onView: (view: View) => void;
}) {
  const { data, setData, view } = props;
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragSet, setDragSet] = useState<string | null>(null);
  const [itemTarget, setItemTarget] = useState<string | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);

  useEffect(() => nameInput.current?.select(), [renaming]);

  const addSet = async () => {
    try {
      const { set } = await api<{ set: GallerySet }>(`/api/admin/collections/${data.id}/sets`, { body: { name: "New set" } });
      setData((d) => ({ ...d, sets: [...d.sets, set] }));
      props.onView({ type: "set", id: set.id });
      setRenaming(set.id);
    } catch (error) {
      toast(handleError(error), "bad");
    }
  };

  const rename = async (set: GallerySet, name: string) => {
    setRenaming(null);
    name = name.trim();
    if (!name || name === set.name) return;
    setData((d) => ({ ...d, sets: d.sets.map((s) => (s.id === set.id ? { ...s, name } : s)) }));
    await api(`/api/admin/sets/${set.id}`, { method: "PATCH", body: { name } }).catch((e) => toast(handleError(e), "bad"));
  };

  const removeSet = async (set: GallerySet) => {
    if (!confirm(set.count ? `Delete "${set.name}" and the ${plural(set.count, "item")} in it?` : `Delete "${set.name}"?`)) return;
    try {
      await api(`/api/admin/sets/${set.id}`, { method: "DELETE" });
      setData((d) => ({ ...d, sets: d.sets.filter((s) => s.id !== set.id), items: d.items.filter((i) => i.setId !== set.id) }));
      if (view.type === "set" && view.id === set.id) props.onView({ type: "set", id: data.sets.find((s) => s.id !== set.id)!.id });
    } catch (error) {
      toast(handleError(error), "bad");
    }
  };

  const reorderSets = async (moving: string, target: string) => {
    if (moving === target) return;
    const ids = data.sets.map((s) => s.id).filter((id) => id !== moving);
    ids.splice(ids.indexOf(target) + (data.sets.findIndex((s) => s.id === moving) < data.sets.findIndex((s) => s.id === target) ? 1 : 0), 0, moving);
    setData((d) => ({ ...d, sets: ids.map((id) => d.sets.find((s) => s.id === id)!) }));
    await api(`/api/admin/collections/${data.id}/sets/order`, { method: "PUT", body: { ids } }).catch((e) => toast(handleError(e), "bad"));
  };

  const moveItems = async (ids: string[], setId: string) => {
    try {
      await api("/api/admin/items/move", { body: { ids, setId } });
      setData((d) => {
        const items = [...d.items.filter((i) => !ids.includes(i.id)), ...d.items.filter((i) => ids.includes(i.id)).map((i) => ({ ...i, setId }))];
        return { ...d, items, sets: d.sets.map((s) => ({ ...s, count: items.filter((i) => i.setId === s.id).length })) };
      });
      toast(`Moved ${plural(ids.length, "item")}`);
    } catch (error) {
      toast(handleError(error), "bad");
    }
  };

  return (
    <div class="sets">
      <div class="sets_head">
        <span>Sets</span>
        <button type="button" class="button" data-variant="ghost" data-size="small" onClick={addSet}>
          <Plus /> Add set
        </button>
      </div>
      <ul class="sets_list">
        {data.sets.map((set) => (
          <li
            key={set.id}
            class="set_row"
            aria-current={view.type === "set" && view.id === set.id ? "true" : undefined}
            data-target={itemTarget === set.id ? "" : undefined}
            draggable={renaming !== set.id}
            onDragStart={(e) => {
              setDragSet(set.id);
              e.dataTransfer!.setData("application/x-vb-set", set.id);
            }}
            onDragEnd={() => setDragSet(null)}
            onDragOver={(e) => {
              const types = e.dataTransfer?.types ?? [];
              if (types.includes("application/x-vb-items") || (dragSet && dragSet !== set.id)) {
                e.preventDefault();
                if (types.includes("application/x-vb-items")) setItemTarget(set.id);
              }
            }}
            onDragLeave={() => setItemTarget(null)}
            onDrop={(e) => {
              e.preventDefault();
              setItemTarget(null);
              const items = e.dataTransfer?.getData("application/x-vb-items");
              if (items) moveItems(JSON.parse(items), set.id);
              else if (dragSet) reorderSets(dragSet, set.id);
              setDragSet(null);
            }}
          >
            <span class="set_grip" aria-hidden="true">
              <Grip />
            </span>
            {renaming === set.id ? (
              <input
                ref={nameInput}
                class="input set_input"
                defaultValue={set.name}
                aria-label="Set name"
                onBlur={(e) => rename(set, e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  if (e.key === "Escape") setRenaming(null);
                }}
              />
            ) : (
              <button type="button" class="set_name" onClick={() => props.onView({ type: "set", id: set.id })} onDblClick={() => setRenaming(set.id)}>
                {set.name} <span class="set_count">{set.count}</span>
              </button>
            )}
            <span class="set_tools">
              <button type="button" class="button" data-variant="ghost" data-size="small" onClick={() => setRenaming(set.id)}>
                Rename
              </button>
              {data.sets.length > 1 && (
                <button type="button" class="icon_button" aria-label={`Delete ${set.name}`} onClick={() => removeSet(set)}>
                  <Trash />
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      <ul class="sets_list sets_filters">
        <li class="set_row" aria-current={view.type === "favourites" ? "true" : undefined}>
          <button type="button" class="set_name" onClick={() => props.onView({ type: "favourites" })}>
            <Heart filled={props.favouriteCount > 0} /> Favourites <span class="set_count">{props.favouriteCount}</span>
          </button>
        </li>
        <li class="set_row" aria-current={view.type === "comments" ? "true" : undefined}>
          <button type="button" class="set_name" onClick={() => props.onView({ type: "comments" })}>
            <Chat /> With comments <span class="set_count">{props.commentCount}</span>
          </button>
        </li>
      </ul>
      <p class="side_hint">Drag sets to reorder them, and photos onto a set to move them.</p>
    </div>
  );
}
