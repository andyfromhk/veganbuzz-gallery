/** "Vega Café" → "vega-cafe": lowercase letters, numbers and single dashes. */
export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
}

/** Addresses the app uses itself, so no collection can have them. */
export const RESERVED_SLUGS = new Set(["admin", "api", "m", "assets", "brand", "favicon.ico", "robots.txt"]);
