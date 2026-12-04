import type { WatermarkSettings } from "../shared/types";
import { logoUrl, watermarkLayout } from "./watermark";
import { useEffect, useState } from "preact/hooks";

const aspects = new Map<string, number>();

/** The watermark laid over a box of the given size (a playing video). */
export function WatermarkOverlay({ settings, width, height }: { settings: WatermarkSettings; width: number; height: number }) {
  const src = logoUrl(settings);
  const [aspect, setAspect] = useState(aspects.get(src) ?? 0);
  useEffect(() => {
    if (aspects.has(src)) return;
    const img = new Image();
    img.onload = () => {
      const a = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 5;
      aspects.set(src, a);
      setAspect(a);
    };
    img.src = src;
  }, [src]);
  if (!aspect || !width || !height) return null;
  const layout = watermarkLayout(settings, width, height, aspect);
  const filter = settings.colour === "dark" ? "brightness(0) saturate(100%)" : settings.colour === "white" ? "brightness(0) invert(1)" : undefined;
  const images = layout.placements.map((p, i) => (
    <img key={i} src={src} alt="" draggable={false} style={{ left: `${p.x}px`, top: `${p.y}px`, width: `${p.w}px`, height: `${p.h}px`, opacity: settings.opacity, filter }} />
  ));
  return (
    <div class="wm_overlay" aria-hidden="true">
      {layout.rotate ? (
        <div style={{ position: "absolute", left: `${width / 2}px`, top: `${height / 2}px`, transform: `rotate(${layout.rotate}rad)` }}>{images}</div>
      ) : (
        images
      )}
    </div>
  );
}
