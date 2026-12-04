// Uploads in progress, bottom right. Stays while you move around the admin.

import { useState } from "preact/hooks";
import { formatSize } from "../ui/format";
import { Check, ChevronDown, Close, Refresh } from "../ui/icons";
import { useStore } from "./store";
import { uploader } from "./uploader";

export function UploadPanel() {
  const queue = useStore(uploader);
  const [open, setOpen] = useState(true);
  const tasks = queue.tasks;
  if (!tasks.length) return null;
  const done = tasks.filter((t) => t.status === "done").length;
  const failed = tasks.filter((t) => t.status === "failed").length;
  const busy = queue.busy;
  const total = tasks.reduce((sum, t) => sum + t.file.size, 0);
  const sent = tasks.reduce((sum, t) => sum + t.file.size * t.progress, 0);
  const label = busy ? `Uploading ${done + 1 > tasks.length ? tasks.length : done + 1} of ${tasks.length}` : failed ? `${failed} didn't upload` : `${done} uploaded`;

  return (
    <section class="uploads" aria-label="Uploads">
      <header class="uploads_head">
        <div>
          <strong>{label}</strong>
          <span>
            {formatSize(sent)} of {formatSize(total)}
          </span>
        </div>
        {failed > 0 && !busy && (
          <button type="button" class="button" data-size="small" onClick={() => uploader.retry()}>
            <Refresh /> Retry
          </button>
        )}
        <button type="button" class="icon_button" aria-label={open ? "Hide list" : "Show list"} aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronDown style={{ rotate: open ? "0deg" : "180deg" }} />
        </button>
        {!busy && (
          <button type="button" class="icon_button" aria-label="Close" onClick={() => uploader.clearFinished()}>
            <Close />
          </button>
        )}
      </header>
      <div class="uploads_bar">
        <span style={{ width: `${total ? (sent / total) * 100 : 0}%` }} />
      </div>
      {open && (
        <ul class="uploads_list">
          {tasks.map((t) => (
            <li key={t.id} data-status={t.status}>
              <span class="uploads_name" title={t.file.name}>
                {t.file.name}
              </span>
              <span class="uploads_state">
                {t.status === "done" ? (
                  <Check />
                ) : t.status === "failed" ? (
                  <button type="button" class="link_button" title={t.error} onClick={() => uploader.retry(t.id)}>
                    Retry
                  </button>
                ) : t.status === "waiting" ? (
                  "Waiting"
                ) : t.status === "preparing" ? (
                  "Preparing"
                ) : (
                  `${Math.round(t.progress * 100)}%`
                )}
              </span>
              {t.status === "failed" && <span class="uploads_error">{t.error}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
