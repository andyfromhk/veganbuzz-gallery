import { useEffect, useRef, useState } from "preact/hooks";
import type { Comment } from "../shared/types";
import { timeAgo } from "./format";
import { toast } from "./toast";

interface Props {
  /** Changes when the photo changes: the comments reload. */
  itemId: string;
  load: () => Promise<Comment[]>;
  post?: (body: string) => Promise<Comment>;
  remove?: (comment: Comment) => Promise<void>;
  onCount?: (count: number) => void;
  placeholder?: string;
  closedNote?: string;
}

export function Comments({ itemId, load, post, remove, onCount, placeholder, closedNote }: Props) {
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    let live = true;
    setComments(null);
    load()
      .then((list) => live && setComments(list))
      .catch((e) => live && (setComments([]), toast(e.message, "bad")));
    return () => {
      live = false;
    };
  }, [itemId]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [comments?.length]);

  const submit = async (e: Event) => {
    e.preventDefault();
    if (!post || !text.trim()) return;
    setBusy(true);
    try {
      const comment = await post(text.trim());
      const next = [...(comments ?? []), comment];
      setComments(next);
      onCount?.(next.length);
      setText("");
    } catch (error) {
      toast((error as Error).message, "bad");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="comments">
      <ol class="comments_list" ref={listRef}>
        {comments === null && <li class="comments_empty">Loading…</li>}
        {comments?.length === 0 && <li class="comments_empty">No comments yet.</li>}
        {comments?.map((c) => (
          <li key={c.id} class="comment" data-admin={c.fromAdmin}>
            <div class="comment_head">
              <span class="comment_author">{c.author}</span>
              {c.fromAdmin && c.author !== "VeganBuzz" && <span class="comment_badge">VeganBuzz</span>}
              <span class="comment_time" title={new Date(c.createdAt).toLocaleString()}>
                {timeAgo(c.createdAt)}
              </span>
            </div>
            <p class="comment_body">{c.body}</p>
            {remove && c.mine && (
              <button
                type="button"
                class="comment_remove"
                onClick={async () => {
                  try {
                    await remove(c);
                    const next = (comments ?? []).filter((x) => x.id !== c.id);
                    setComments(next);
                    onCount?.(next.length);
                  } catch (error) {
                    toast((error as Error).message, "bad");
                  }
                }}
              >
                Delete
              </button>
            )}
          </li>
        ))}
      </ol>
      {post ? (
        <form class="comments_form" onSubmit={submit}>
          <label class="sr-only" for={`comment-${itemId}`}>
            Your comment
          </label>
          <textarea
            id={`comment-${itemId}`}
            value={text}
            placeholder={placeholder ?? "Write a comment…"}
            maxLength={2000}
            onInput={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(e);
            }}
          />
          <button class="button" data-variant="primary" data-size="small" type="submit" disabled={busy || !text.trim()}>
            {busy ? "Sending…" : "Send"}
          </button>
        </form>
      ) : (
        closedNote && <p class="comments_form comments_empty">{closedNote}</p>
      )}
    </div>
  );
}
