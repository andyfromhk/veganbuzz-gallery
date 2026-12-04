import { useEffect, useRef } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Close } from "./icons";

/** A modal <dialog>: Escape and the close button call onClose. */
export function Dialog(props: { title: string; onClose: () => void; children: ComponentChildren; wide?: boolean; label?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    const cancel = (e: Event) => {
      e.preventDefault();
      props.onClose();
    };
    dialog.addEventListener("cancel", cancel);
    return () => dialog.removeEventListener("cancel", cancel);
  }, []);
  return (
    <dialog
      ref={ref}
      class="dialog"
      data-size={props.wide ? "wide" : undefined}
      aria-label={props.label ?? props.title}
      onClick={(e) => {
        if (e.target === ref.current) props.onClose();
      }}
    >
      <div class="dialog_inner">
        <div class="dialog_head">
          <h2>{props.title}</h2>
          <button class="icon_button" type="button" aria-label="Close" onClick={props.onClose}>
            <Close />
          </button>
        </div>
        {props.children}
      </div>
    </dialog>
  );
}
