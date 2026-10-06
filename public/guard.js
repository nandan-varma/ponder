// Loads before the app, in plain JS, so it works even when the app's modules fail.
// It logs every uncaught error and, if the UI is gone, draws a crash screen
// instead of leaving an empty glass window.
(() => {
  let last = null;
  let shown = false;

  const text = (e) => (e instanceof Error ? `${e.name}: ${e.message}\n\n${e.stack ?? ""}` : String(e));
  const log = (message) => {
    try {
      window.__TAURI_INTERNALS__?.invoke("plugin:log|log", { level: 5, message }).catch(() => {});
    } catch {}
  };

  const fatal = (error, detail) => {
    if (shown) return;
    shown = true;
    const report = text(error ?? last ?? "The interface stopped rendering.") + (detail ?? "");
    log(`fatal: ${report}`);
    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    const fg = dark ? "#ececee" : "#1f2024";
    const root = document.getElementById("root") ?? document.body;
    root.innerHTML = "";
    root.style.cssText = `position:fixed;inset:0;display:flex;flex-direction:column;gap:16px;padding:32px;
      font:13px/1.4 system-ui;color:${fg};background:${dark ? "rgb(20 20 22 / .92)" : "rgb(250 250 251 / .92)"};user-select:text;-webkit-user-select:text`;
    const el = (tag, css, content) => {
      const n = document.createElement(tag);
      n.style.cssText = css;
      if (content) n.textContent = content;
      root.append(n);
      return n;
    };
    el("div", "font-size:20px;font-weight:600", "Ponder crashed");
    el("div", "opacity:.7", "Your tabs and settings are saved. Reload to continue; the error is also in the log.");
    el("pre", `flex:1;min-height:0;overflow:auto;margin:0;padding:16px;border-radius:12px;white-space:pre-wrap;
      font:11px/1.5 ui-monospace,monospace;color:${dark ? "#ff7b72" : "#cf222e"};background:${dark ? "#ffffff0d" : "#0000000a"}`, report);
    const row = el("div", "display:flex;gap:8px");
    const button = (label, onclick) => {
      const b = document.createElement("button");
      b.textContent = label;
      b.onclick = onclick;
      b.style.cssText = `padding:4px 12px;border-radius:6px;border:1px solid ${dark ? "#ffffff24" : "#00000024"};background:none;color:inherit;font:inherit`;
      row.append(b);
    };
    button("Reload", () => location.reload());
    button("Copy error", () => navigator.clipboard.writeText(report));
  };
  window.__ponderFatal = fatal;

  const root = () => document.getElementById("root");
  // An error while nothing is on screen (a failed start) is fatal.
  const onError = (e) => {
    last = e;
    log(`uncaught: ${text(e)}`);
    setTimeout(() => !root()?.childElementCount && fatal(e), 0);
  };
  // WebKit reports a harmless ResizeObserver notice as an error.
  const benign = (e) => /ResizeObserver loop/.test(e.message ?? "");
  addEventListener("error", (e) => benign(e) || onError(e.error ?? e.message));
  addEventListener("unhandledrejection", (e) => onError(e.reason));

  // The UI vanishing after it rendered is fatal too, whatever caused it.
  addEventListener("DOMContentLoaded", () => {
    const el = root();
    if (!el) return;
    let mounted = false;
    new MutationObserver(() => {
      if (el.childElementCount) mounted = true;
      else if (mounted) fatal(last);
    }).observe(el, { childList: true });
  });
})();
