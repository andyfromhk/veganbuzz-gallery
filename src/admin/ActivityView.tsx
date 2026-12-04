// Who opened the gallery and when, what they downloaded, favourited and
// commented on, and the emails you sent.

import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { ActivityEvent, CollectionDetail, EmailRecord, VisitorSummary } from "../shared/types";
import { api } from "../ui/api";
import { formatDateTime, formatSize, plural, timeAgo } from "../ui/format";
import { Chat, Download, Eye, Heart, Mail, Send } from "../ui/icons";
import { toast } from "../ui/toast";
import { handleError } from "./App";

interface Activity {
  events: ActivityEvent[];
  more: boolean;
  emails: EmailRecord[];
  totals: Record<string, number>;
  visitors: VisitorSummary[];
}

/** Runs of the same thing by the same person close together become one line. */
interface Group {
  key: string;
  type: string;
  who: string;
  events: ActivityEvent[];
}

function group(events: ActivityEvent[]): Group[] {
  const groups: Group[] = [];
  for (const e of events) {
    const last = groups[groups.length - 1];
    const lastTime = last ? new Date(last.events[last.events.length - 1].createdAt).getTime() : 0;
    const groupable = ["favourite", "unfavourite", "download", "comment"].includes(e.type);
    if (last && groupable && last.type === e.type && last.events[0].visitorId === e.visitorId && lastTime - new Date(e.createdAt).getTime() < 20 * 60_000) {
      last.events.push(e);
    } else groups.push({ key: String(e.id), type: e.type, who: e.who, events: [e] });
  }
  return groups;
}

function describe(g: Group): string {
  const n = g.events.length;
  const first = g.events[0];
  const file = String(first.detail.filename ?? "a file");
  switch (g.type) {
    case "view":
      return first.detail.fromEmail ? "opened the gallery from your email" : "opened the gallery";
    case "download":
      return n === 1 ? `downloaded ${file}` : `downloaded ${n} files`;
    case "zip":
      return `downloaded ${first.detail.set === "Everything" ? "everything" : `“${first.detail.set}”`} as a zip (${plural(Number(first.detail.count), "file")}, ${formatSize(Number(first.detail.bytes ?? 0))})`;
    case "favourite":
      return n === 1 ? `favourited ${file}` : `favourited ${n} items`;
    case "unfavourite":
      return n === 1 ? `took ${file} out of their favourites` : `took ${n} items out of their favourites`;
    case "comment":
      return n === 1 ? `commented on ${file}: “${first.detail.text}”` : `left ${n} comments`;
    case "selection":
      return `sent their selection: ${plural(Number(first.detail.count), "favourite")}${first.detail.note ? `, with the note “${first.detail.note}”` : ""}`;
    case "email":
      return `emailed the gallery to ${first.detail.to}`;
    default:
      return g.type;
  }
}

const ICONS: Record<string, () => JSX.Element> = {
  view: () => <Eye />,
  download: () => <Download />,
  zip: () => <Download />,
  favourite: () => <Heart filled />,
  unfavourite: () => <Heart />,
  comment: () => <Chat />,
  selection: () => <Send />,
  email: () => <Mail />,
};

export function ActivityView({ data }: { data: CollectionDetail }) {
  const [activity, setActivity] = useState<Activity | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    api<Activity>(`/api/admin/collections/${data.id}/activity`)
      .then(setActivity)
      .catch((e) => toast(handleError(e), "bad"));
  }, [data.id]);

  if (!activity) {
    return (
      <div class="center_page">
        <div class="spinner" />
      </div>
    );
  }

  const t = activity.totals;
  const stats: [string, number][] = [
    ["Visits", t.views],
    ["People", t.visitors],
    ["Downloads", t.downloads],
    ["Favourites", t.favourites],
    ["Comments", t.comments],
  ];

  return (
    <div class="activity">
      <ul class="stats">
        {stats.map(([label, n]) => (
          <li key={label}>
            <strong>{n ?? 0}</strong>
            <span>{label}</span>
          </li>
        ))}
      </ul>

      <section class="activity_section">
        <h2>People</h2>
        {activity.visitors.length === 0 ? (
          <p class="field_hint">Nobody has opened it yet.{data.status === "draft" ? " It's still a draft: share it to publish it." : ""}</p>
        ) : (
          <div class="table_wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>Who</th>
                  <th>Visits</th>
                  <th>Last seen</th>
                  <th>Favourites</th>
                  <th>Downloads</th>
                  <th>Comments</th>
                  <th>On</th>
                </tr>
              </thead>
              <tbody>
                {activity.visitors.map((v) => (
                  <tr key={v.id}>
                    <td>
                      <strong>{v.name || v.email || "Guest"}</strong>
                      {v.name && v.email && <span class="table_sub">{v.email}</span>}
                    </td>
                    <td>{v.visits}</td>
                    <td title={formatDateTime(v.lastSeenAt)}>{timeAgo(v.lastSeenAt)}</td>
                    <td>{v.favourites}</td>
                    <td>{v.downloads}</td>
                    <td>{v.comments}</td>
                    <td>
                      {v.device}
                      {v.place && <span class="table_sub">{v.place}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section class="activity_section">
        <h2>Timeline</h2>
        {activity.events.length === 0 ? (
          <p class="field_hint">Nothing yet.</p>
        ) : (
          <ol class="timeline">
            {group(activity.events).map((g) => (
              <li key={g.key} data-type={g.type}>
                <span class="timeline_icon">{(ICONS[g.type] ?? ICONS.view)()}</span>
                <div>
                  <p>
                    <strong>{g.type === "email" ? "You" : g.who}</strong> {describe(g)}
                  </p>
                  <p class="timeline_meta">
                    <time dateTime={g.events[0].createdAt}>{formatDateTime(g.events[0].createdAt)}</time>
                    {g.events[0].device && ` · ${g.events[0].device}`}
                    {g.events[0].place && ` · ${g.events[0].place}`}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
        {activity.more && (
          <button
            type="button"
            class="button"
            disabled={loadingMore}
            onClick={async () => {
              setLoadingMore(true);
              const last = activity.events[activity.events.length - 1];
              const next = await api<Activity>(`/api/admin/collections/${data.id}/activity?before=${last.id}`).catch((e) => (toast(handleError(e), "bad"), null));
              if (next) setActivity({ ...activity, events: [...activity.events, ...next.events], more: next.more });
              setLoadingMore(false);
            }}
          >
            Show older
          </button>
        )}
      </section>

      <section class="activity_section">
        <h2>Emails sent</h2>
        {activity.emails.length === 0 ? (
          <p class="field_hint">None yet. Use Share to email the gallery to your client.</p>
        ) : (
          <div class="table_wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>To</th>
                  <th>Sent</th>
                  <th>Link opened</th>
                </tr>
              </thead>
              <tbody>
                {activity.emails.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <strong>{m.to}</strong>
                      <span class="table_sub">{m.subject}</span>
                    </td>
                    <td>{m.error ? <span class="pill" data-tone="bad" title={m.error}>Not sent</span> : formatDateTime(m.sentAt)}</td>
                    <td>{m.clickedAt ? formatDateTime(m.clickedAt) : <span class="field_hint">Not yet</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
