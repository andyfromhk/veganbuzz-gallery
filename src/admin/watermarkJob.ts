// Remakes watermarked previews after the watermark settings change (or for
// files uploaded before). Runs in the background while the admin is open.

import type { Settings } from "../shared/types";
import { api } from "../ui/api";
import { loadLogo, rewatermark } from "./images";
import { Store } from "./store";

interface Pending {
  version: number;
  total: number;
  assets: { id: string; kind: string; large: string }[];
}

class WatermarkJob extends Store {
  running = false;
  done = 0;
  total = 0;
  failed = 0;

  async start() {
    if (this.running) return;
    this.running = true;
    this.done = 0;
    this.failed = 0;
    this.changed();
    const skip = new Set<string>();
    try {
      for (;;) {
        const pending = await api<Pending>("/api/admin/watermark/pending");
        const todo = pending.assets.filter((a) => !skip.has(a.id));
        this.total = this.done + pending.total - skip.size;
        this.changed();
        if (!todo.length) break;
        const settings = await api<Settings>("/api/admin/settings");
        const logo = await loadLogo(settings.watermark);
        for (const asset of todo) {
          try {
            const response = await fetch(asset.large);
            if (!response.ok) throw new Error(`preview ${response.status}`);
            const { wmThumb, wmLarge } = await rewatermark(await response.blob(), settings.watermark, logo);
            for (const [variant, blob] of [["wm-thumb", wmThumb], ["wm-large", wmLarge]] as const) {
              const put = await fetch(`/api/admin/assets/${asset.id}/preview/${variant}`, { method: "PUT", headers: { "content-type": blob.type }, body: blob });
              if (!put.ok) throw new Error(`upload ${put.status}`);
            }
            await api(`/api/admin/assets/${asset.id}/watermarked`, { body: { version: settings.watermark.version } });
            this.done++;
          } catch (error) {
            console.warn("watermark failed", asset.id, error);
            skip.add(asset.id);
            this.failed++;
          }
          this.changed();
        }
      }
    } catch (error) {
      console.warn("watermark job stopped", error);
    } finally {
      this.running = false;
      this.changed();
    }
  }
}

export const watermarkJob = new WatermarkJob();
