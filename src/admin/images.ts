// Everything the admin page does to images, in the browser: reading photos
// and video frames, making the previews, and drawing the watermark.

import type { WatermarkSettings } from "../shared/types";
import { logoUrl, watermarkLayout } from "../ui/watermark";

export const LARGE = 2048;
export const THUMB = 900;

export interface Source {
  image: CanvasImageSource;
  width: number;
  height: number;
  close: () => void;
}

function canvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(width));
  c.height = Math.max(1, Math.round(height));
  return c;
}

function context(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return ctx;
}

/** Fits a size inside a box, never making it bigger. */
export function fit(width: number, height: number, maxW: number, maxH: number): { w: number; h: number } {
  const ratio = Math.min(1, maxW / width, maxH / height);
  return { w: Math.max(1, Math.round(width * ratio)), h: Math.max(1, Math.round(height * ratio)) };
}

/** Scales down in halves first: sharper than one big jump. */
export function scale(source: CanvasImageSource, sw: number, sh: number, w: number, h: number): HTMLCanvasElement {
  let current = source;
  let cw = sw;
  let ch = sh;
  while (cw / 2 >= w && ch / 2 >= h) {
    const next = canvas(cw / 2, ch / 2);
    context(next).drawImage(current, 0, 0, next.width, next.height);
    if (current !== source && current instanceof HTMLCanvasElement) current.width = 0;
    current = next;
    cw = next.width;
    ch = next.height;
  }
  const out = canvas(w, h);
  context(out).drawImage(current, 0, 0, out.width, out.height);
  if (current !== source && current instanceof HTMLCanvasElement) current.width = 0;
  return out;
}

let webp: boolean | null = null;

function toBlob(c: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => c.toBlob(resolve, type, quality));
}

/** WebP where the browser can make it (smaller), JPEG where it can't (Safari). */
export async function encode(c: HTMLCanvasElement): Promise<Blob> {
  if (webp !== false) {
    const blob = await toBlob(c, "image/webp", 0.84);
    if (blob && blob.type === "image/webp") {
      webp = true;
      return blob;
    }
    webp = false;
  }
  const blob = await toBlob(c, "image/jpeg", 0.86);
  if (!blob) throw new Error("The browser couldn't make a preview.");
  return blob;
}

/** Reads a photo, turned the right way up. */
export async function decodeImage(file: Blob): Promise<Source> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { image: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return { image: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    }
  }
}

function waitFor(target: EventTarget, event: string, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), ms);
    target.addEventListener(event, () => (clearTimeout(timer), resolve()), { once: true });
    target.addEventListener("error", () => (clearTimeout(timer), reject(new Error("can't read this video"))), { once: true });
  });
}

/** A video's size and length, and a frame from near its start for the poster. */
export async function readVideo(file: File): Promise<{ frame: Source | null; width: number; height: number; duration: number | null }> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  try {
    await waitFor(video, "loadedmetadata", 20000);
    const duration = Number.isFinite(video.duration) ? video.duration : null;
    const width = video.videoWidth;
    const height = video.videoHeight;
    try {
      video.currentTime = Math.min(Math.max(0.1, (duration ?? 1) * 0.1), 2);
      await waitFor(video, "seeked", 20000);
      if (video.readyState < 2) await waitFor(video, "loadeddata", 10000);
      const c = canvas(width, height);
      context(c).drawImage(video, 0, 0, width, height);
      return { frame: { image: c, width, height, close: () => (c.width = 0) }, width, height, duration };
    } catch {
      return { frame: null, width, height, duration };
    }
  } catch {
    return { frame: null, width: 0, height: 0, duration: null };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

// ---------- Watermark ----------

const logos = new Map<string, Promise<HTMLImageElement>>();

export function loadLogo(s: WatermarkSettings): Promise<HTMLImageElement> {
  const url = logoUrl(s);
  let logo = logos.get(url);
  if (!logo) {
    logo = (async () => {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    })();
    logos.set(url, logo);
    logo.catch(() => logos.delete(url));
  }
  return logo;
}

function tinted(logo: HTMLImageElement, w: number, h: number, colour: WatermarkSettings["colour"]): HTMLCanvasElement {
  const c = canvas(Math.ceil(w), Math.ceil(h));
  const ctx = context(c);
  ctx.drawImage(logo, 0, 0, c.width, c.height);
  if (colour !== "original") {
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = colour === "white" ? "#ffffff" : "#1d2a31";
    ctx.fillRect(0, 0, c.width, c.height);
  }
  return c;
}

export function drawWatermark(ctx: CanvasRenderingContext2D, width: number, height: number, logo: HTMLImageElement, s: WatermarkSettings) {
  const aspect = logo.naturalWidth && logo.naturalHeight ? logo.naturalWidth / logo.naturalHeight : 5;
  const layout = watermarkLayout(s, width, height, aspect);
  if (!layout.placements.length) return;
  const first = layout.placements[0];
  const mark = tinted(logo, first.w, first.h, s.colour);
  ctx.save();
  ctx.globalAlpha = s.opacity;
  if (layout.rotate) {
    ctx.translate(width / 2, height / 2);
    ctx.rotate(layout.rotate);
  }
  for (const p of layout.placements) ctx.drawImage(mark, p.x, p.y, p.w, p.h);
  ctx.restore();
  mark.width = 0;
}

function watermarked(source: HTMLCanvasElement, logo: HTMLImageElement, s: WatermarkSettings): HTMLCanvasElement {
  const c = canvas(source.width, source.height);
  const ctx = context(c);
  ctx.drawImage(source, 0, 0);
  drawWatermark(ctx, c.width, c.height, logo, s);
  return c;
}

export interface Previews {
  thumb: Blob;
  large: Blob;
  wmThumb: Blob;
  wmLarge: Blob;
}

/** The four previews: grid and full-screen, each plain and watermarked. */
export async function makePreviews(source: Source, s: WatermarkSettings, logo: HTMLImageElement): Promise<Previews> {
  const l = fit(source.width, source.height, LARGE, LARGE);
  const large = scale(source.image, source.width, source.height, l.w, l.h);
  const t = fit(l.w, l.h, THUMB, THUMB * 3);
  const thumb = scale(large, l.w, l.h, t.w, t.h);
  const wmLarge = watermarked(large, logo, s);
  const wmThumb = watermarked(thumb, logo, s);
  try {
    const [a, b, c, d] = await Promise.all([encode(thumb), encode(large), encode(wmThumb), encode(wmLarge)]);
    return { thumb: a, large: b, wmThumb: c, wmLarge: d };
  } finally {
    for (const x of [large, thumb, wmLarge, wmThumb]) x.width = 0;
  }
}

/** Remakes the watermarked previews from the plain full-screen one. */
export async function rewatermark(largeBlob: Blob, s: WatermarkSettings, logo: HTMLImageElement): Promise<{ wmThumb: Blob; wmLarge: Blob }> {
  const source = await decodeImage(largeBlob);
  try {
    const large = canvas(source.width, source.height);
    context(large).drawImage(source.image, 0, 0);
    const t = fit(source.width, source.height, THUMB, THUMB * 3);
    const thumb = scale(large, source.width, source.height, t.w, t.h);
    const wmLarge = watermarked(large, logo, s);
    const wmThumb = watermarked(thumb, logo, s);
    const [a, b] = await Promise.all([encode(wmThumb), encode(wmLarge)]);
    for (const x of [large, thumb, wmLarge, wmThumb]) x.width = 0;
    return { wmThumb: a, wmLarge: b };
  } finally {
    source.close();
  }
}

/** A sample of the watermark on a photo, for the settings page. */
export async function watermarkSample(target: HTMLCanvasElement, photo: CanvasImageSource | null, s: WatermarkSettings) {
  const ctx = context(target);
  ctx.clearRect(0, 0, target.width, target.height);
  if (photo) ctx.drawImage(photo, 0, 0, target.width, target.height);
  else {
    const g = ctx.createLinearGradient(0, 0, target.width, target.height);
    g.addColorStop(0, "#9bb0a0");
    g.addColorStop(1, "#4b6159");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, target.width, target.height);
  }
  drawWatermark(ctx, target.width, target.height, await loadLogo(s), s);
}
