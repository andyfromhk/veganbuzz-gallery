import { DEFAULT_EMAIL, DEFAULT_WATERMARK } from "../src/shared/defaults";
import type { EmailSettings, Settings, WatermarkSettings } from "../src/shared/types";
import type { Env } from "./env";
import { clamp } from "./util";

export async function getSettings(env: Env): Promise<Settings> {
  const { results } = await env.DB.prepare("SELECT key, value FROM settings").all<{ key: string; value: string }>();
  const stored = Object.fromEntries(results.map((r) => [r.key, safeJson(r.value)]));
  return {
    watermark: { ...DEFAULT_WATERMARK, ...(stored.watermark ?? {}) },
    email: { ...DEFAULT_EMAIL, ...(stored.email ?? {}) },
  };
}

function safeJson(text: string): Record<string, unknown> | null {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function saveSetting(env: Env, key: keyof Settings, value: unknown): Promise<void> {
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(key, JSON.stringify(value))
    .run();
}

const POSITIONS = ["center", "bottom-right", "bottom-left", "top-right", "top-left", "tiled"];
const COLOURS = ["white", "dark", "original"];

/** Applies a change to the watermark; its version goes up when the look changes. */
export function mergeWatermark(current: WatermarkSettings, change: Partial<WatermarkSettings>): WatermarkSettings {
  const next: WatermarkSettings = {
    size: change.size !== undefined ? clamp(Number(change.size) || current.size, 0.05, 0.9) : current.size,
    opacity: change.opacity !== undefined ? clamp(Number(change.opacity) || current.opacity, 0.05, 1) : current.opacity,
    position: change.position && POSITIONS.includes(change.position) ? change.position : current.position,
    colour: change.colour && COLOURS.includes(change.colour) ? change.colour : current.colour,
    logo: change.logo !== undefined ? change.logo : current.logo,
    version: current.version,
  };
  const changed = (["size", "opacity", "position", "colour", "logo"] as const).some((k) => next[k] !== current[k]);
  if (changed) next.version = current.version + 1;
  return next;
}

export function mergeEmail(current: EmailSettings, change: Partial<EmailSettings>): EmailSettings {
  const next = { ...current };
  for (const key of Object.keys(DEFAULT_EMAIL) as (keyof EmailSettings)[]) {
    const value = change[key];
    if (value === undefined) continue;
    if (typeof DEFAULT_EMAIL[key] === "boolean") (next[key] as boolean) = Boolean(value);
    else (next[key] as string) = String(value).slice(0, 5000);
  }
  return next;
}
