// Small messages at the bottom of the screen.

let box: HTMLElement | null = null;

export function toast(message: string, tone: "good" | "bad" = "good", ms = 3500) {
  if (!box) {
    box = document.createElement("div");
    box.className = "toasts";
    box.setAttribute("role", "status");
    box.setAttribute("aria-live", "polite");
    document.body.append(box);
  }
  const el = document.createElement("div");
  el.className = "toast";
  el.dataset.tone = tone;
  el.textContent = message;
  box.append(el);
  setTimeout(() => el.remove(), ms);
}
