// Where the watermark logo goes on a photo of a given size. Shared by the
// admin page (which draws it into the watermarked previews) and the video
// player (which lays the same logo over a playing video).

import type { WatermarkSettings } from "../shared/types";

export interface Placement {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WatermarkLayout {
  /** Radians. When not 0, placements are measured from the photo's centre. */
  rotate: number;
  placements: Placement[];
}

const TILT = (-25 * Math.PI) / 180;

/** aspect: the logo's width ÷ height. */
export function watermarkLayout(s: WatermarkSettings, width: number, height: number, aspect: number): WatermarkLayout {
  const margin = 0.04 * Math.min(width, height);
  if (s.position === "tiled") {
    const w = Math.max(s.size * width * 0.6, 24);
    const h = w / aspect;
    const stepX = w * 1.5;
    const stepY = h * 3.2;
    const d = Math.hypot(width, height);
    const cols = Math.ceil(d / stepX) + 2;
    const rows = Math.ceil(d / stepY) + 2;
    const placements: Placement[] = [];
    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * (stepX / 2);
      for (let c = 0; c < cols; c++) {
        placements.push({ x: -d / 2 - stepX + c * stepX + offset, y: -d / 2 - stepY / 2 + r * stepY, w, h });
      }
    }
    return { rotate: TILT, placements };
  }
  let w = s.size * width;
  let h = w / aspect;
  const maxH = height * 0.8;
  if (h > maxH) {
    h = maxH;
    w = h * aspect;
  }
  const x = s.position.endsWith("left") ? margin : s.position.endsWith("right") ? width - w - margin : (width - w) / 2;
  const y = s.position.startsWith("top") ? margin : s.position.startsWith("bottom") ? height - h - margin : (height - h) / 2;
  return { rotate: 0, placements: [{ x, y, w, h }] };
}

/** Where to load the watermark logo from. */
export function logoUrl(s: WatermarkSettings): string {
  return s.logo ? `/m/logo?v=${s.version}` : "/brand/watermark-logo.png";
}
