// The emails: a gallery's invitation to the client, and notes to you when a
// client sends their selection, comments or downloads. Sent with Cloudflare
// Email Service (the EMAIL binding).

import type { EmailSettings } from "../src/shared/types";
import type { Env } from "./env";
import { escapeHtml } from "./util";

const NAVY = "#2f4858";
const YELLOW = "#ffde59";

export interface SendResult {
  ok: boolean;
  messageId?: string;
  error?: string;
}

export async function sendEmail(
  env: Env,
  settings: EmailSettings,
  message: { to: string | string[]; subject: string; html: string; text: string },
): Promise<SendResult> {
  try {
    const sent = await env.EMAIL.send({
      from: { email: env.FROM_EMAIL, name: settings.fromName || env.FROM_NAME || "VeganBuzz" },
      to: message.to,
      ...(settings.replyTo ? { replyTo: settings.replyTo } : {}),
      subject: message.subject,
      html: message.html,
      text: message.text,
    });
    return { ok: true, messageId: sent?.messageId };
  } catch (error) {
    const e = error as { code?: string; message?: string };
    return { ok: false, error: explain(e.code, e.message) };
  }
}

/** What to do when an email didn't send, by Cloudflare's error code. */
function explain(code?: string, message = ""): string {
  switch (code) {
    case "E_SENDER_NOT_VERIFIED":
    case "E_SENDER_DOMAIN_NOT_AVAILABLE":
      return "Cloudflare hasn't finished setting up email sending for your domain (Email → Email Sending in the dashboard).";
    case "E_RECIPIENT_SUPPRESSED":
      return "That address bounced or complained before, so Cloudflare won't send to it.";
    case "E_RATE_LIMIT_EXCEEDED":
    case "E_DAILY_LIMIT_EXCEEDED":
      return "Cloudflare's sending limit was reached. Try again later.";
    default:
      return `${code ?? "Error"}: ${message}`.trim();
  }
}

/** Swaps {client}, {collection}, {link} and {password} for their values. */
export function fillIn(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? values[key] : match));
}

function paragraphs(text: string): string {
  return text
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 16px">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

function layout(publicUrl: string, inner: string, preheader: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:#f4f3ef;font-family:Helvetica,Arial,sans-serif;color:#1d2a31">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f3ef"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td style="background:${NAVY};padding:22px 28px"><img src="${publicUrl}/brand/watermark-logo.png" alt="VeganBuzz" width="150" style="display:block;width:150px;height:auto;border:0"></td></tr>
${inner}
</table>
<p style="margin:16px 0 0;font-size:12px;color:#5f6b72">VeganBuzz · Food and brand photography · <a href="https://www.veganbuzz.com.au" style="color:#5f6b72">veganbuzz.com.au</a></p>
</td></tr></table></body></html>`;
}

function button(href: string, label: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 20px"><tr><td style="background:${YELLOW};border-radius:999px">
<a href="${escapeHtml(href)}" style="display:inline-block;padding:14px 28px;font-weight:bold;font-size:16px;color:${NAVY};text-decoration:none">${escapeHtml(label)}</a></td></tr></table>`;
}

export interface InviteContent {
  collection: string;
  eventDate: string | null;
  message: string;
  signature: string;
  link: string;
  password: string;
  coverUrl: string | null;
  kind: "proofing" | "delivery";
}

/** The client's invitation: cover photo, message, button and password. */
export function inviteEmail(publicUrl: string, c: InviteContent): { html: string; text: string } {
  const date = c.eventDate ? new Date(`${c.eventDate}T12:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" }) : "";
  const label = c.kind === "proofing" ? "Choose your favourites" : "View and download";
  const cover = c.coverUrl
    ? `<tr><td><a href="${escapeHtml(c.link)}"><img src="${escapeHtml(c.coverUrl)}" alt="" width="600" style="display:block;width:100%;height:auto;border:0"></a></td></tr>`
    : "";
  const password = c.password
    ? `<p style="margin:0 0 6px;font-size:13px;color:#5f6b72">Password</p>
<p style="margin:0 0 20px;font-family:Menlo,Consolas,monospace;font-size:17px;background:#f7f6f2;border:1px solid #e3e0d8;border-radius:8px;padding:10px 14px;display:inline-block">${escapeHtml(c.password)}</p>`
    : "";
  const html = layout(
    publicUrl,
    `${cover}<tr><td style="padding:28px 28px 8px">
<h1 style="margin:0 0 4px;font-size:24px;line-height:1.25;color:${NAVY}">${escapeHtml(c.collection)}</h1>
${date ? `<p style="margin:0 0 20px;font-size:14px;color:#5f6b72">${escapeHtml(date)}</p>` : ""}
<div style="font-size:15px;line-height:1.6">${paragraphs(c.message)}</div>
${button(c.link, label)}
${password}
<div style="font-size:15px;line-height:1.6">${paragraphs(c.signature)}</div>
<p style="margin:12px 0 20px;font-size:12px;color:#5f6b72">Button not working? Copy this link into your browser:<br><a href="${escapeHtml(c.link)}" style="color:${NAVY};word-break:break-all">${escapeHtml(c.link)}</a></p>
</td></tr>`,
    c.message.split("\n").find((l) => l.trim() && !/^hi\b/i.test(l.trim())) ?? c.collection,
  );
  const text = [
    c.collection + (date ? ` (${date})` : ""),
    "",
    c.message.trim(),
    "",
    `${label}: ${c.link}`,
    c.password ? `Password: ${c.password}` : "",
    "",
    c.signature.trim(),
  ]
    .filter((line, i, all) => line !== "" || all[i - 1] !== "")
    .join("\n");
  return { html, text };
}

/** A note to you (selection sent, a comment, a download). */
export function noteEmail(publicUrl: string, heading: string, lines: string[], link: string, linkLabel: string): { html: string; text: string } {
  const html = layout(
    publicUrl,
    `<tr><td style="padding:28px">
<h1 style="margin:0 0 16px;font-size:20px;line-height:1.3;color:${NAVY}">${escapeHtml(heading)}</h1>
<div style="font-size:15px;line-height:1.6">${lines.map((l) => `<p style="margin:0 0 10px">${escapeHtml(l).replace(/\n/g, "<br>")}</p>`).join("")}</div>
${button(link, linkLabel)}
</td></tr>`,
    heading,
  );
  return { html, text: [heading, "", ...lines, "", `${linkLabel}: ${link}`].join("\n") };
}
