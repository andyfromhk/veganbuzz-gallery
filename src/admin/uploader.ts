// The upload queue. For each file: make the previews (and watermarked ones)
// in the browser, send them, send the original (in 16 MB parts when it's
// big) while working out its CRC-32, then add it to the set.

import { crc32 } from "../shared/crc32";
import type { Item, Settings } from "../shared/types";
import { api } from "../ui/api";
import { decodeImage, loadLogo, makePreviews, readVideo, type Previews, type Source } from "./images";
import { Store } from "./store";

export interface UploadTask {
  id: string;
  file: File;
  kind: "image" | "video";
  collectionId: string;
  setId: string;
  position: number;
  replaceItemId?: string;
  status: "waiting" | "preparing" | "uploading" | "done" | "failed";
  /** 0 to 1. */
  progress: number;
  error?: string;
  assetId?: string;
}

const VIDEO_EXT = /\.(mp4|m4v|mov|webm|avi|mkv|mts|3gp)$/i;
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|heic|heif|avif|tiff?|bmp)$/i;

export function kindOf(file: File): "image" | "video" | null {
  if (file.type.startsWith("video/") || VIDEO_EXT.test(file.name)) return "video";
  if (file.type.startsWith("image/") || IMAGE_EXT.test(file.name)) return "image";
  return null;
}

function contentType(file: File): string {
  if (file.type) return file.type;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return (
    { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic", heif: "image/heif", mov: "video/quicktime", mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm" }[ext] ??
    "application/octet-stream"
  );
}

async function retry<T>(work: () => Promise<T>, tries = 4): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      const status = (error as { status?: number }).status ?? 0;
      if (attempt >= tries || (status >= 400 && status < 500 && status !== 408 && status !== 429)) throw error;
      await new Promise((r) => setTimeout(r, 800 * 2 ** attempt));
    }
  }
}

/** PUT with upload progress (fetch can't report it). */
function put(url: string, body: Blob | ArrayBuffer, type: string, onProgress?: (sent: number) => void): Promise<any> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("content-type", type);
    xhr.responseType = "json";
    if (onProgress) xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.response);
      else reject(Object.assign(new Error(xhr.response?.error ?? `Upload failed (${xhr.status})`), { status: xhr.status }));
    };
    xhr.onerror = () => reject(Object.assign(new Error("The connection dropped."), { status: 0 }));
    xhr.send(body);
  });
}

class Uploader extends Store {
  tasks: UploadTask[] = [];
  private active = 0;
  private preparing: Promise<void> = Promise.resolve();
  private settings: Promise<Settings> | null = null;
  private itemListeners = new Set<(item: Item, task: UploadTask) => void>();
  private next = 0;

  constructor() {
    super();
    addEventListener("beforeunload", (e) => {
      if (this.busy) e.preventDefault();
    });
  }

  get busy() {
    return this.tasks.some((t) => t.status === "waiting" || t.status === "preparing" || t.status === "uploading");
  }

  onItem(listener: (item: Item, task: UploadTask) => void) {
    this.itemListeners.add(listener);
    return () => this.itemListeners.delete(listener);
  }

  add(tasks: Omit<UploadTask, "id" | "status" | "progress">[]) {
    this.settings = null;
    for (const t of tasks) this.tasks.push({ ...t, id: `u${++this.next}`, status: "waiting", progress: 0 });
    this.changed();
    this.pump();
  }

  retry(id?: string) {
    for (const t of this.tasks) if (t.status === "failed" && (!id || t.id === id)) Object.assign(t, { status: "waiting", progress: 0, error: undefined });
    this.changed();
    this.pump();
  }

  clearFinished() {
    this.tasks = this.tasks.filter((t) => t.status !== "done" && t.status !== "failed");
    this.changed();
  }

  private pump() {
    while (this.active < 3) {
      const task = this.tasks.find((t) => t.status === "waiting");
      if (!task) return;
      this.active++;
      task.status = "preparing";
      this.changed();
      this.run(task)
        .catch((error) => {
          task.status = "failed";
          task.error = (error as Error).message;
          if (task.assetId) api(`/api/admin/uploads/${task.assetId}`, { method: "DELETE" }).catch(() => {});
          task.assetId = undefined;
        })
        .finally(() => {
          this.active--;
          this.changed();
          this.pump();
        });
    }
  }

  private update(task: UploadTask, change: Partial<UploadTask>) {
    Object.assign(task, change);
    this.changed();
  }

  /** One file at a time makes previews: decoding big photos takes memory. */
  private async prepare(task: UploadTask) {
    let release!: () => void;
    const turn = this.preparing;
    this.preparing = new Promise((r) => (release = r));
    await turn;
    try {
      this.settings ??= api<Settings>("/api/admin/settings");
      const settings = await this.settings;
      let source: Source | null = null;
      let width = 0;
      let height = 0;
      let duration: number | null = null;
      if (task.kind === "image") {
        try {
          source = await decodeImage(task.file);
          width = source.width;
          height = source.height;
        } catch {
          // A format this browser can't show (HEIC outside Safari): uploaded without previews.
        }
      } else {
        const video = await readVideo(task.file);
        source = video.frame;
        width = video.width;
        height = video.height;
        duration = video.duration;
      }
      let previews: Previews | null = null;
      let previewType: string | null = null;
      if (source) {
        try {
          const logo = await loadLogo(settings.watermark);
          previews = await makePreviews(source, settings.watermark, logo);
          previewType = previews.large.type;
        } finally {
          source.close();
        }
      }
      return { settings, previews, previewType, width, height, duration };
    } finally {
      release();
    }
  }

  private async run(task: UploadTask) {
    const { settings, previews, previewType, width, height, duration } = await this.prepare(task);
    this.update(task, { status: "uploading", progress: 0.05 });
    const file = task.file;
    const created = await retry(() =>
      api<{ assetId: string; multipart: boolean; partSize: number }>("/api/admin/uploads", {
        body: { filename: file.name, size: file.size, contentType: contentType(file), kind: task.kind, width, height, duration, hasPreview: Boolean(previews), previewType },
      }),
    );
    task.assetId = created.assetId;
    const base = `/api/admin/uploads/${created.assetId}`;
    if (previews) {
      const list: [string, Blob][] = [
        ["thumb", previews.thumb],
        ["large", previews.large],
        ["wm-thumb", previews.wmThumb],
        ["wm-large", previews.wmLarge],
      ];
      await Promise.all(list.map(([variant, blob]) => retry(() => put(`/api/admin/assets/${created.assetId}/preview/${variant}`, blob, blob.type))));
    }
    this.update(task, { progress: 0.1 });
    const total = Math.max(1, file.size);
    const report = (sent: number) => this.update(task, { progress: 0.1 + 0.88 * Math.min(1, sent / total) });
    let crc = 0;
    if (!created.multipart) {
      const bytes = await file.arrayBuffer();
      crc = crc32(new Uint8Array(bytes));
      await retry(() => put(`${base}/original`, bytes, contentType(file), report));
    } else {
      await retry(() => api(`${base}/multipart`, { method: "POST" }));
      const parts: { partNumber: number; etag: string }[] = [];
      const size = created.partSize;
      for (let n = 1, offset = 0; offset < file.size; n++, offset += size) {
        const bytes = await file.slice(offset, offset + size).arrayBuffer();
        crc = crc32(new Uint8Array(bytes), crc);
        const part = await retry(() => put(`${base}/part/${n}`, bytes, "application/octet-stream", (sent) => report(offset + sent)));
        parts.push({ partNumber: part.partNumber, etag: part.etag });
      }
      await retry(() => api(`${base}/complete`, { body: { parts } }));
    }
    const finished = await retry(() =>
      api<{ item: Item }>(`${base}/finish`, {
        body: { setId: task.setId, position: task.position, crc32: crc, wmVersion: previews ? settings.watermark.version : 0, replaceItemId: task.replaceItemId ?? null },
      }),
    );
    this.update(task, { status: "done", progress: 1 });
    for (const l of this.itemListeners) l(finished.item, task);
  }
}

export const uploader = new Uploader();
