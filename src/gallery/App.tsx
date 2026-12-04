// The client's gallery: password page, cover, tabs, the photos, favourites,
// comments and downloads.

import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Comment, GalleryContent, GalleryInfo, Item } from "../shared/types";
import { api, ApiError, setApiHeader } from "../ui/api";
import { Comments } from "../ui/Comments";
import { Dialog } from "../ui/Dialog";
import { formatDate, formatDuration, formatSize, plural } from "../ui/format";
import { Chat, ChevronDown, Download, Heart, Image as ImageIcon, Lock, Play, Send, Video } from "../ui/icons";
import { Lightbox } from "../ui/Lightbox";
import { Masonry } from "../ui/Masonry";
import { toast } from "../ui/toast";

const slug = decodeURIComponent(location.pathname.split("/").filter(Boolean)[0] ?? "");
const params = new URLSearchParams(location.search);
const asClient = params.get("as") === "client";
if (asClient) setApiHeader("x-view-as", "client");
const inviteToken = params.get("t");
const base = `/api/g/${encodeURIComponent(slug)}`;

export function App() {
  const [info, setInfo] = useState<GalleryInfo | null>(null);
  const [content, setContent] = useState<GalleryContent | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const loadContent = async (): Promise<void> => {
    try {
      setContent(await api<GalleryContent>(`${base}/content`));
    } catch (error) {
      if (error instanceof ApiError && error.code === "locked") return loadInfo();
      setProblem((error as Error).message);
    }
  };

  const loadInfo = async (): Promise<void> => {
    try {
      const next = await api<GalleryInfo>(`${base}${inviteToken ? `?t=${encodeURIComponent(inviteToken)}` : ""}`);
      setInfo(next);
      document.title = `${next.name} · VeganBuzz`;
      if (next.unavailable) return;
      if (next.allowed) return loadContent();
      if (!next.needsPassword && !next.needsEmail) {
        await api(`${base}/access`, { body: { t: inviteToken } });
        return loadContent();
      }
    } catch (error) {
      setProblem(error instanceof ApiError && error.status === 404 ? "We couldn't find that gallery. Check the link in your email." : (error as Error).message);
    }
  };

  useEffect(() => {
    if (slug) loadInfo();
  }, []);

  if (!slug) return <Landing />;
  if (problem) return <Message title="Sorry" text={problem} />;
  if (!info) return <Loading />;
  if (info.unavailable === "draft") return <Message title={info.name} text="This gallery isn't ready yet. We'll email you as soon as it is." />;
  if (info.unavailable === "expired") return <Message title={info.name} text="This gallery has expired. Email hello@veganbuzz.com.au if you still need the files." />;
  if (!info.allowed && !content) {
    if (info.needsPassword || info.needsEmail) {
      return (
        <Gate
          info={info}
          onEnter={() => {
            if (inviteToken) {
              const url = new URL(location.href);
              url.searchParams.delete("t");
              history.replaceState(history.state, "", url);
            }
            setInfo({ ...info, allowed: true });
            loadContent();
          }}
        />
      );
    }
  }
  if (!content) return <Loading />;
  return <Gallery content={content} setContent={setContent} />;
}

function Loading() {
  return (
    <div class="center_page" aria-busy="true">
      <div class="spinner" />
    </div>
  );
}

function Brand() {
  return <img class="brand_logo" src="/brand/logo-white.svg" alt="VeganBuzz" width="1500" height="286" />;
}

function Message({ title, text }: { title: string; text: string }) {
  return (
    <main class="gate">
      <div class="gate_inner">
        <Brand />
        <h1 class="gate_title">{title}</h1>
        <p class="gate_text">{text}</p>
      </div>
    </main>
  );
}

function Landing() {
  return (
    <main class="gate">
      <div class="gate_inner">
        <Brand />
        <h1 class="gate_title">Client galleries</h1>
        <p class="gate_text">Open your gallery with the link in the email we sent you.</p>
        <a class="button" data-variant="accent" href="https://www.veganbuzz.com.au">
          Visit veganbuzz.com.au
        </a>
      </div>
    </main>
  );
}

// ---------- Password page ----------

function Gate({ info, onEnter }: { info: GalleryInfo; onEnter: () => void }) {
  const [password, setPassword] = useState("");
  const [email, setEmail] = useState(info.invitedEmail ?? "");
  const [name, setName] = useState("");
  const [error, setError] = useState<{ text: string; field?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`${base}/access`, { body: { password, email, name, t: inviteToken } });
      onEnter();
    } catch (err) {
      const apiError = err as ApiError;
      setError({ text: apiError.message, field: apiError.field });
    } finally {
      setBusy(false);
    }
  };

  return (
    <main class="gate">
      <div class="gate_inner">
        <Brand />
        <p class="gate_eyebrow">{info.kind === "proofing" ? "Proofing gallery" : "Your photos"}</p>
        <h1 class="gate_title">{info.name}</h1>
        {info.eventDate && <p class="gate_text">{formatDate(info.eventDate)}</p>}
        <form class="gate_card" onSubmit={submit} noValidate>
          {info.needsPassword && (
            <label class="field">
              <span class="field_label">Password</span>
              <input
                type="text"
                autoComplete="off"
                autoCapitalize="none"
                spellcheck={false}
                value={password}
                onInput={(e) => setPassword(e.currentTarget.value)}
                aria-invalid={error?.field === "password"}
                autoFocus={!info.invitedEmail || !info.needsEmail}
                required
              />
              <span class="field_hint">It's in the email we sent you.</span>
            </label>
          )}
          {info.needsEmail && (
            <>
              <label class="field">
                <span class="field_label">Your email</span>
                <input
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  value={email}
                  onInput={(e) => setEmail(e.currentTarget.value)}
                  aria-invalid={error?.field === "email"}
                  required
                />
              </label>
              <label class="field">
                <span class="field_label">
                  Your name <span class="field_optional">(optional)</span>
                </span>
                <input type="text" autoComplete="name" value={name} onInput={(e) => setName(e.currentTarget.value)} />
                <span class="field_hint">Your favourites are saved to your email, so they're there on any device.</span>
              </label>
            </>
          )}
          {error && (
            <p class="field_error" role="alert">
              {error.text}
            </p>
          )}
          <button class="button gate_button" data-variant="accent" type="submit" disabled={busy}>
            <Lock /> {busy ? "Opening…" : "View gallery"}
          </button>
        </form>
      </div>
    </main>
  );
}

// ---------- The gallery ----------

type Tab = string; // a set id, or "favourites"

function Gallery({ content, setContent }: { content: GalleryContent; setContent: (c: GalleryContent) => void }) {
  const { features } = content;
  const firstSet = content.sets[0]?.id ?? "";
  const [tab, setTabState] = useState<Tab>(() => {
    const wanted = params.get("set");
    if (wanted === "favourites" && features.favourites) return "favourites";
    return content.sets.some((s) => s.id === wanted) ? wanted! : firstSet;
  });
  const [open, setOpen] = useState<number | null>(null);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [dialog, setDialog] = useState<"download" | "selection" | null>(null);
  const galleryRef = useRef<HTMLElement>(null);

  const favourites = content.items.filter((i) => i.favourite);
  const shown = useMemo(() => (tab === "favourites" ? favourites : content.items.filter((i) => i.setId === tab)), [tab, content.items]);
  const protect = !features.download;

  const setTab = (next: Tab) => {
    setTabState(next);
    const url = new URL(location.href);
    url.searchParams.set("set", next);
    history.replaceState(history.state, "", url);
    const top = galleryRef.current?.getBoundingClientRect().top ?? 0;
    if (top < 0) galleryRef.current?.scrollIntoView();
  };

  const updateItem = (id: string, change: Partial<Item>) => {
    setContent({ ...content, items: content.items.map((i) => (i.id === id ? { ...i, ...change } : i)) });
  };

  const toggleFavourite = async (item: Item) => {
    if (content.preview) {
      toast("You're previewing: favourites are for your clients.");
      return;
    }
    const on = !item.favourite;
    updateItem(item.id, { favourite: on });
    try {
      await api(`${base}/favourites/${item.id}`, { method: on ? "PUT" : "DELETE" });
    } catch (error) {
      updateItem(item.id, { favourite: !on });
      toast((error as Error).message, "bad");
    }
  };

  const openComments = (index: number) => {
    setOpen(index);
    setCommentsOpen(true);
  };

  const download = (url: string) => {
    const a = document.createElement("a");
    a.href = url;
    a.download = "";
    document.body.append(a);
    a.click();
    a.remove();
  };

  const showSelection = content.kind === "proofing" && features.favourites;

  return (
    <>
      {content.preview && (
        <div class="preview_banner">
          You're previewing this gallery as VeganBuzz. Clients see the password page first.{" "}
          <a href={`${location.pathname}?as=client`} target="_blank" rel="noopener">
            See it as a client
          </a>
        </div>
      )}
      <Cover content={content} onView={() => galleryRef.current?.scrollIntoView({ behavior: "smooth" })} />
      <header class="bar">
        <div class="bar_inner">
          <div class="bar_title">
            <img class="bar_logo" src="/brand/logo-white.svg" alt="VeganBuzz" width="1500" height="286" />
            <span class="bar_name">{content.name}</span>
          </div>
          <nav class="bar_tabs" aria-label="Sets">
            {content.sets.map((s) => (
              <button key={s.id} type="button" class="bar_tab" aria-current={tab === s.id ? "page" : undefined} onClick={() => setTab(s.id)}>
                {s.name}
                <span class="bar_count">{s.count}</span>
              </button>
            ))}
            {features.favourites && (
              <button type="button" class="bar_tab" data-kind="favourites" aria-current={tab === "favourites" ? "page" : undefined} onClick={() => setTab("favourites")}>
                <Heart filled={favourites.length > 0} /> Favourites
                <span class="bar_count">{favourites.length}</span>
              </button>
            )}
          </nav>
          <div class="bar_actions">
            {features.download && (
              <button type="button" class="button" data-variant="accent" data-size="small" onClick={() => setDialog("download")}>
                <Download /> <span class="bar_label">Download</span>
              </button>
            )}
            {showSelection && (
              <button type="button" class="button" data-variant="accent" data-size="small" onClick={() => setDialog("selection")}>
                <Send /> <span class="bar_label">Send my selection</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main class="gallery" ref={galleryRef}>
        {content.message && tab !== "favourites" && <p class="gallery_message">{content.message}</p>}
        {tab === "favourites" && (
          <div class="gallery_intro">
            <h2>Your favourites</h2>
            <p>
              {favourites.length
                ? `${plural(favourites.length, "favourite")}. ${showSelection ? "When you're happy with your picks, send them to us." : ""}`
                : "Tap the heart on the photos and videos you love and they'll gather here."}
            </p>
            {favourites.length > 0 && (
              <div class="gallery_intro_actions">
                {showSelection && (
                  <button type="button" class="button" data-variant="primary" onClick={() => setDialog("selection")}>
                    <Send /> Send my selection
                  </button>
                )}
                {features.download && (
                  <button type="button" class="button" onClick={() => download(`${base}/zip?favourites=1`)}>
                    <Download /> Download favourites
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        {shown.length === 0 && tab !== "favourites" && <p class="gallery_empty">Nothing here yet.</p>}
        <Masonry
          items={shown}
          render={(item, index) => (
            <Tile
              item={item}
              features={features}
              protect={protect}
              onOpen={() => setOpen(index)}
              onFavourite={() => toggleFavourite(item)}
              onComments={() => openComments(index)}
              onDownload={() => download(`${base}/download/${item.id}`)}
            />
          )}
        />
      </main>
      <footer class="footer">
        <img src="/brand/logo-white.svg" alt="VeganBuzz" width="1500" height="286" />
        <p>
          Food and brand photography · <a href="https://www.veganbuzz.com.au">veganbuzz.com.au</a>
        </p>
      </footer>

      {open !== null && shown[open] && (
        <Lightbox
          items={shown}
          index={open}
          onIndex={setOpen}
          onClose={() => {
            setOpen(null);
            setCommentsOpen(false);
          }}
          protect={protect}
          watermark={content.watermark}
          caption={(item) => (item.kind === "video" && item.duration ? formatDuration(item.duration) : "")}
          actions={(item) => (
            <>
              {features.favourites && (
                <button
                  type="button"
                  class="icon_button"
                  aria-pressed={item.favourite}
                  data-active={item.favourite}
                  aria-label={item.favourite ? "Remove from favourites" : "Add to favourites"}
                  onClick={() => toggleFavourite(item)}
                >
                  <Heart filled={item.favourite} />
                </button>
              )}
              {(features.comments || item.comments > 0) && (
                <button type="button" class="icon_button lightbox_comments" aria-label="Comments" data-active={commentsOpen} onClick={() => setCommentsOpen(!commentsOpen)}>
                  <Chat />
                  {item.comments > 0 && <span class="badge">{item.comments}</span>}
                </button>
              )}
              {features.download && (
                <button type="button" class="icon_button" aria-label="Download" onClick={() => download(`${base}/download/${item.id}`)}>
                  <Download />
                </button>
              )}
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
                      load={() => api<{ comments: Comment[] }>(`${base}/comments/${item.id}`).then((r) => r.comments)}
                      post={features.comments || content.preview ? (body) => api<{ comment: Comment }>(`${base}/comments/${item.id}`, { body: { body } }).then((r) => r.comment) : undefined}
                      remove={(c) => api(`${base}/comments/${item.id}/${c.id}`, { method: "DELETE" }).then(() => {})}
                      onCount={(count) => updateItem(item.id, { comments: count })}
                      placeholder="Anything you'd like changed? Let us know."
                      closedNote="Comments are closed for this gallery."
                    />
                  ),
                }
              : null
          }
        />
      )}

      {dialog === "download" && <DownloadDialog content={content} favourites={favourites} onClose={() => setDialog(null)} onDownload={download} />}
      {dialog === "selection" && (
        <SelectionDialog
          content={content}
          count={favourites.length}
          onClose={() => setDialog(null)}
          onSent={(sentAt) => setContent({ ...content, selectionSentAt: sentAt })}
          onShowFavourites={() => {
            setDialog(null);
            setTab("favourites");
          }}
        />
      )}
    </>
  );
}

function Cover({ content, onView }: { content: GalleryContent; onView: () => void }) {
  const cover = content.cover;
  const image = cover?.large ?? cover?.thumb;
  return (
    <section class="cover" data-has-image={Boolean(image)}>
      {image && (
        <img
          class="cover_image"
          src={image}
          alt=""
          draggable={false}
          onContextMenu={content.features.download ? undefined : (e) => e.preventDefault()}
          style={{ objectPosition: `${cover!.x}% ${cover!.y}%` }}
        />
      )}
      <div class="cover_shade" />
      <div class="cover_content">
        <img class="cover_logo" src="/brand/logo-white.svg" alt="VeganBuzz" width="1500" height="286" />
        <div class="cover_text">
          <p class="cover_eyebrow">{content.kind === "proofing" ? "Proofing gallery" : "Your photos"}</p>
          <h1 class="cover_title">{content.name}</h1>
          {content.eventDate && <p class="cover_date">{formatDate(content.eventDate)}</p>}
          <button type="button" class="button" data-variant="accent" onClick={onView}>
            View gallery <ChevronDown />
          </button>
        </div>
      </div>
    </section>
  );
}

function Tile(props: {
  item: Item;
  features: GalleryContent["features"];
  protect: boolean;
  onOpen: () => void;
  onFavourite: () => void;
  onComments: () => void;
  onDownload: () => void;
}) {
  const { item, features } = props;
  const [loaded, setLoaded] = useState(false);
  return (
    <div class="tile" data-loaded={loaded} data-favourite={item.favourite}>
      <button type="button" class="tile_open" onClick={props.onOpen} aria-label={`Open ${item.kind === "video" ? "video" : "photo"}${item.filename ? ` ${item.filename}` : ""}`}>
        {item.thumb ? (
          <img
            src={item.thumb}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            onLoad={() => setLoaded(true)}
            onContextMenu={props.protect ? (e) => e.preventDefault() : undefined}
          />
        ) : (
          <span class="tile_placeholder">
            {item.kind === "video" ? <Video /> : <ImageIcon />}
            <span>Preparing…</span>
          </span>
        )}
        {item.kind === "video" && (
          <span class="tile_video">
            <Play /> {formatDuration(item.duration)}
          </span>
        )}
      </button>
      <div class="tile_actions">
        {features.download && (
          <button type="button" class="tile_action tile_hover" aria-label="Download" onClick={props.onDownload}>
            <Download />
          </button>
        )}
        {(features.comments || item.comments > 0) && (
          <button type="button" class="tile_action" data-has={item.comments > 0} aria-label={`Comments (${item.comments})`} onClick={props.onComments}>
            <Chat />
            {item.comments > 0 && <span class="tile_count">{item.comments}</span>}
          </button>
        )}
        {features.favourites && (
          <button
            type="button"
            class="tile_action tile_heart"
            aria-pressed={item.favourite}
            aria-label={item.favourite ? "Remove from favourites" : "Add to favourites"}
            onClick={props.onFavourite}
          >
            <Heart filled={item.favourite} />
          </button>
        )}
      </div>
      {features.filenames && item.filename && <span class="tile_name">{item.filename}</span>}
    </div>
  );
}

function DownloadDialog(props: { content: GalleryContent; favourites: Item[]; onClose: () => void; onDownload: (url: string) => void }) {
  const { content, favourites } = props;
  const size = (items: Item[]) => items.reduce((sum, i) => sum + i.size, 0);
  const options = [
    ...(content.sets.length > 1 ? [{ label: "Everything", items: content.items, url: `${base}/zip` }] : []),
    ...content.sets.map((s) => {
      const items = content.items.filter((i) => i.setId === s.id);
      return { label: s.name, items, url: `${base}/zip?set=${s.id}` };
    }),
    ...(content.features.favourites && favourites.length ? [{ label: "Your favourites", items: favourites, url: `${base}/zip?favourites=1` }] : []),
  ];
  return (
    <Dialog title="Download" onClose={props.onClose}>
      <p class="field_hint">Full-size files, in a zip. Big downloads can take a few minutes: your browser shows the progress.</p>
      <ul class="download_list">
        {options.map((o) => (
          <li key={o.url}>
            <div>
              <strong>{o.label}</strong>
              <span>
                {plural(o.items.length, "file")} · {formatSize(size(o.items))}
              </span>
            </div>
            <button
              type="button"
              class="button"
              data-variant="primary"
              data-size="small"
              onClick={() => {
                props.onDownload(o.url);
                toast("Your download is starting…");
                props.onClose();
              }}
            >
              <Download /> Download
            </button>
          </li>
        ))}
      </ul>
      <p class="field_hint">To save just one, open it and use the download button.</p>
    </Dialog>
  );
}

function SelectionDialog(props: { content: GalleryContent; count: number; onClose: () => void; onSent: (sentAt: string) => void; onShowFavourites: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  if (!props.count) {
    return (
      <Dialog title="Send my selection" onClose={props.onClose}>
        <p>Tap the heart on the photos and videos you'd like, then come back here to send them to us.</p>
        <div class="dialog_actions">
          <button type="button" class="button" data-variant="primary" onClick={props.onClose}>
            OK
          </button>
        </div>
      </Dialog>
    );
  }
  if (sent) {
    return (
      <Dialog title="Thank you!" onClose={props.onClose}>
        <p>We've got your {plural(props.count, "favourite")} and we'll be in touch soon. You can still change your favourites and send them again.</p>
        <div class="dialog_actions">
          <button type="button" class="button" data-variant="primary" onClick={props.onClose}>
            Done
          </button>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog title="Send my selection" onClose={props.onClose}>
      <p>
        Send your <button type="button" class="link_button" onClick={props.onShowFavourites}>{plural(props.count, "favourite")}</button> to VeganBuzz?
        {props.content.selectionSentAt && ` (A selection was last sent on ${formatDate(props.content.selectionSentAt, "short")}.)`}
      </p>
      <label class="field">
        <span class="field_label">
          A note for us <span class="field_optional">(optional)</span>
        </span>
        <textarea value={note} maxLength={2000} onInput={(e) => setNote(e.currentTarget.value)} placeholder="E.g. please brighten the dessert shots a little" />
      </label>
      <div class="dialog_actions">
        <button type="button" class="button" onClick={props.onClose}>
          Not yet
        </button>
        <button
          type="button"
          class="button"
          data-variant="primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const result = await api<{ sentAt: string }>(`${base}/selection`, { body: { note } });
              props.onSent(result.sentAt);
              setSent(true);
            } catch (error) {
              toast((error as Error).message, "bad");
            } finally {
              setBusy(false);
            }
          }}
        >
          <Send /> {busy ? "Sending…" : "Send selection"}
        </button>
      </div>
    </Dialog>
  );
}
