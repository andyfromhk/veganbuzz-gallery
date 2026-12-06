// The admin: your login, the collections, a collection, and settings.

import { useEffect, useState } from "preact/hooks";
import { api, ApiError } from "../ui/api";
import { Logout, Refresh } from "../ui/icons";
import { CollectionPage } from "./CollectionPage";
import { Library } from "./Library";
import { Collections } from "./Collections";
import { navigate, onLink, useLocation } from "./router";
import { AppSettings } from "./AppSettings";
import { useStore } from "./store";
import { UploadPanel } from "./UploadPanel";
import { watermarkJob } from "./watermarkJob";

export function App() {
  const [state, setState] = useState<"checking" | "login" | "in">("checking");
  const url = useLocation();

  useEffect(() => {
    api("/api/admin/me")
      .then(() => setState("in"))
      .catch(() => setState("login"));
    const onUnauthorised = () => setState("login");
    addEventListener("vb:login", onUnauthorised);
    return () => removeEventListener("vb:login", onUnauthorised);
  }, []);

  useEffect(() => {
    if (state === "in") watermarkJob.start();
  }, [state]);

  if (state === "checking") return <div class="center_page"><div class="spinner" /></div>;
  if (state === "login") return <Login onIn={() => setState("in")} />;

  const parts = url.pathname.replace(/^\/admin\/?/, "").split("/").filter(Boolean);
  let page;
  let active: "collections" | "library" | "settings" = "collections";
  if (parts[0] === "collections" && parts[1]) page = <CollectionPage key={parts[1]} id={parts[1]} />;
  else if (parts[0] === "library") {
    page = <Library />;
    active = "library";
  } else if (parts[0] === "settings") {
    page = <AppSettings />;
    active = "settings";
  } else page = <Collections />;

  return (
    <div class="shell">
      <header class="topbar">
        <a class="topbar_logo" href="/admin" onClick={onLink} aria-label="Collections">
          <img src="/brand/logo-white.svg" alt="VeganBuzz" width="1500" height="286" />
          <span class="topbar_tag">Gallery</span>
        </a>
        <nav class="topbar_nav" aria-label="Admin">
          <a href="/admin" onClick={onLink} aria-current={active === "collections" ? "page" : undefined}>
            Collections
          </a>
          <a href="/admin/library" onClick={onLink} aria-current={active === "library" ? "page" : undefined}>
            Library
          </a>
          <a href="/admin/settings" onClick={onLink} aria-current={active === "settings" ? "page" : undefined}>
            Settings
          </a>
        </nav>
        <WatermarkStatus />
        <button
          class="topbar_logout"
          type="button"
          onClick={async () => {
            await api("/api/admin/logout", { method: "POST" }).catch(() => {});
            setState("login");
            navigate("/admin", true);
          }}
        >
          <Logout /> Log out
        </button>
      </header>
      <main class="shell_main">{page}</main>
      <UploadPanel />
    </div>
  );
}

function WatermarkStatus() {
  const job = useStore(watermarkJob);
  if (!job.running || job.total === 0) return null;
  return (
    <span class="topbar_job" title="Making watermarked previews with your latest watermark settings">
      <Refresh /> <span class="topbar_job_label">Watermarks</span> {job.done} / {job.total}
    </span>
  );
}

function Login({ onIn }: { onIn: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <main class="login">
      <form
        class="login_card"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            await api("/api/admin/login", { body: { password } });
            onIn();
          } catch (err) {
            setError((err as ApiError).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div class="login_brand">
          <img src="/brand/logo-white.svg" alt="VeganBuzz" width="1500" height="286" />
          <span class="topbar_tag">Gallery</span>
        </div>
        <label class="field">
          <span class="field_label">Admin password</span>
          <input type="password" autoComplete="current-password" value={password} onInput={(e) => setPassword(e.currentTarget.value)} autoFocus required />
        </label>
        {error && (
          <p class="field_error" role="alert">
            {error}
          </p>
        )}
        <button class="button" data-variant="accent" type="submit" disabled={busy}>
          {busy ? "Logging in…" : "Log in"}
        </button>
      </form>
    </main>
  );
}

/** Any 401 from the admin API sends you back to the login. */
export function handleError(error: unknown): string {
  if (error instanceof ApiError && error.status === 401) dispatchEvent(new Event("vb:login"));
  return (error as Error).message;
}
