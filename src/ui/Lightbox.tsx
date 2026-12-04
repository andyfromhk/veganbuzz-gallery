// Full-screen viewer for photos and videos: arrows, swipe, keyboard, an
// optional side panel (comments), and the top bar's buttons from the page.

import type { ComponentChildren, CSSProperties, JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Item, WatermarkSettings } from "../shared/types";
import { ChevronLeft, ChevronRight, Close, Image as ImageIcon, Video } from "./icons";
import { WatermarkOverlay } from "./WatermarkOverlay";

interface Props {
  items: Item[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
  /** Buttons for the top bar. */
  actions?: (item: Item) => ComponentChildren;
  /** A panel beside the photo (comments), when open. */
  side?: { title: string; body: (item: Item) => ComponentChildren; onClose: () => void } | null;
  caption?: (item: Item) => string;
  watermark?: WatermarkSettings | null;
  /** Make saving harder: no right-click menu, no video download button. */
  protect?: boolean;
}

export function Lightbox({ items, index, onIndex, onClose, actions, side, caption, watermark, protect }: Props) {
  const item = items[index];
  const viewRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ w: 0, h: 0 });
  const [loaded, setLoaded] = useState<string | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const el = viewRef.current!;
    const measure = () => setView({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The phone's back button closes the viewer instead of leaving the page.
  useEffect(() => {
    history.pushState({ vbLightbox: true }, "");
    const onPop = () => onClose();
    addEventListener("popstate", onPop);
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      removeEventListener("popstate", onPop);
      root.style.overflow = overflow;
      if (history.state?.vbLightbox) history.back();
    };
  }, []);

  const go = (step: number) => {
    const next = index + step;
    if (next >= 0 && next < items.length) onIndex(next);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.("input, textarea, select");
      if (typing) return;
      if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "Escape") {
        e.preventDefault();
        if (side) side.onClose();
        else onClose();
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  // Load the next and previous photos ahead.
  useEffect(() => {
    for (const i of [index + 1, index - 1, index + 2]) {
      const other = items[i];
      if (other?.large && other.kind === "image") new Image().src = other.large;
    }
  }, [index, items]);

  if (!item) return null;

  const pad = view.w < 768 ? 0 : 24;
  const maxW = Math.max(0, view.w - pad * 2);
  const maxH = Math.max(0, view.h - pad * 2);
  const ratio = item.width / item.height || 1.5;
  let w = maxW;
  let h = w / ratio;
  if (h > maxH) {
    h = maxH;
    w = h * ratio;
  }
  const box: CSSProperties = { left: `${(view.w - w) / 2}px`, top: `${(view.h - h) / 2}px`, width: `${w}px`, height: `${h}px` };
  const noMenu = protect ? (e: Event) => e.preventDefault() : undefined;

  return (
    <div class="lightbox" role="dialog" aria-modal="true" aria-label="Photo viewer">
      <div class="lightbox_stage">
        <div class="lightbox_bar">
          <span class="lightbox_count">
            {index + 1} / {items.length}
          </span>
          {item.filename && <span class="lightbox_name">{item.filename}</span>}
          {actions?.(item)}
          <button class="icon_button" type="button" aria-label="Close (Esc)" onClick={onClose}>
            <Close />
          </button>
        </div>
        <div
          ref={viewRef}
          class="lightbox_view"
          onPointerDown={(e) => {
            if (e.pointerType !== "mouse") touch.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerUp={(e) => {
            const start = touch.current;
            touch.current = null;
            if (!start) return;
            const dx = e.clientX - start.x;
            if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(e.clientY - start.y)) go(dx < 0 ? 1 : -1);
          }}
          onPointerCancel={() => (touch.current = null)}
        >
          {view.w > 0 && (
            <div class="lightbox_media" style={box} onContextMenu={noMenu} key={item.id}>
              {item.kind === "video" && item.video ? (
                <>
                  <video
                    src={item.video}
                    poster={item.large ?? undefined}
                    controls
                    playsInline
                    autoPlay
                    preload="metadata"
                    controlsList={protect ? "nodownload" : undefined}
                    disablePictureInPicture={protect}
                  />
                  {watermark && <WatermarkOverlay settings={watermark} width={w} height={h} />}
                </>
              ) : item.large || item.thumb ? (
                <>
                  {item.thumb && loaded !== item.id && <img class="lightbox_low" src={item.thumb} alt="" draggable={false} />}
                  <img
                    class="lightbox_high"
                    src={item.large ?? item.thumb ?? ""}
                    alt={item.filename || "Photo"}
                    draggable={false}
                    onLoad={() => setLoaded(item.id)}
                  />
                </>
              ) : (
                <div class="lightbox_placeholder">
                  <div>
                    {item.kind === "video" ? <Video /> : <ImageIcon />}
                    <p>Preview not available yet</p>
                  </div>
                </div>
              )}
            </div>
          )}
          {index > 0 && (
            <button class="lightbox_nav" data-dir="prev" type="button" aria-label="Previous" onClick={() => go(-1)}>
              <ChevronLeft />
            </button>
          )}
          {index < items.length - 1 && (
            <button class="lightbox_nav" data-dir="next" type="button" aria-label="Next" onClick={() => go(1)}>
              <ChevronRight />
            </button>
          )}
        </div>
        <p class="lightbox_caption">{caption?.(item) ?? ""}</p>
      </div>
      {side && (
        <aside class="lightbox_side" aria-label={side.title}>
          <div class="lightbox_side_head">
            <h2>{side.title}</h2>
            <button class="icon_button" type="button" aria-label="Close panel" onClick={side.onClose}>
              <Close />
            </button>
          </div>
          {side.body(item)}
        </aside>
      )}
    </div>
  );
}
