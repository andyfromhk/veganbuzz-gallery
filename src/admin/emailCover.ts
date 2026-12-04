// The cover photo for the gallery email, as a JPEG. The previews are WebP,
// which Outlook on Windows can't show, so this is made just before sending:
// cropped to 3:2 around the cover's focus point, watermarked when the
// collection is. The server only uses it while it matches the collection.

import type { CollectionDetail, Item, Settings } from "../shared/types";
import { decodeImage, drawWatermark, loadLogo, scale } from "./images";

const WIDTH = 1200;
const RATIO = 3 / 2;

/** The same choice the server makes: the chosen cover, else the first photo. */
function coverItem(data: CollectionDetail): Item | undefined {
  return data.items.find((i) => i.id === data.coverItemId && i.hasPreview) ?? data.items.find((i) => i.hasPreview && i.kind === "image");
}

export async function prepareEmailCover(data: CollectionDetail, settings: Settings): Promise<void> {
  const item = coverItem(data);
  if (!item?.large) return;
  const stamp = `${item.assetId}|${data.coverX}|${data.coverY}|${data.watermark ? settings.watermark.version : 0}`;
  const photo = await fetch(item.large).then((r) => (r.ok ? r.blob() : Promise.reject(new Error("The cover photo didn't load."))));
  const source = await decodeImage(photo);
  let jpeg: Blob | null;
  try {
    let sw = source.width;
    let sh = sw / RATIO;
    if (sh > source.height) {
      sh = source.height;
      sw = sh * RATIO;
    }
    const sx = Math.min(Math.max(0, (source.width * data.coverX) / 100 - sw / 2), source.width - sw);
    const sy = Math.min(Math.max(0, (source.height * data.coverY) / 100 - sh / 2), source.height - sh);
    const crop = document.createElement("canvas");
    crop.width = Math.round(sw);
    crop.height = Math.round(sh);
    crop.getContext("2d")!.drawImage(source.image, sx, sy, sw, sh, 0, 0, crop.width, crop.height);
    const w = Math.min(WIDTH, crop.width);
    const out = scale(crop, crop.width, crop.height, w, Math.round(w / RATIO));
    crop.width = 0;
    if (data.watermark) drawWatermark(out.getContext("2d")!, out.width, out.height, await loadLogo(settings.watermark), settings.watermark);
    jpeg = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, "image/jpeg", 0.85));
    out.width = 0;
  } finally {
    source.close();
  }
  if (!jpeg) return;
  const response = await fetch(`/api/admin/collections/${data.id}/email-cover?stamp=${encodeURIComponent(stamp)}`, {
    method: "PUT",
    headers: { "content-type": "image/jpeg" },
    body: jpeg,
    credentials: "same-origin",
  });
  if (!response.ok) throw new Error("The email cover didn't save.");
}
