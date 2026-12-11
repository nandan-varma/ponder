import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { Crash } from "./components/Crash";
import { seedAppearance } from "./lib/appearance";
import { describe } from "./lib/log";
import { installLongTaskLogging, markStartup } from "./lib/startup";
import { toast } from "./lib/toast";
import "./styles.css";

declare global {
  /** From `public/guard.js`: the plain-DOM crash screen, for when React itself can't render. */
  interface Window {
    __ponderFatal?: (error: unknown, detail?: string) => void;
  }
}

markStartup("script");
installLongTaskLogging();
// The mirrored settings from index.html are already on the document; the store needs them too.
seedAppearance();

// `guard.js` logs every uncaught error. Ones outside rendering (handlers, timers,
// promises) leave the UI standing, so they only need saying.
window.addEventListener("error", (e) => /ResizeObserver loop/.test(e.message) || toast(`Something went wrong: ${describe(e.error ?? e.message)}`, "error"));
window.addEventListener("unhandledrejection", (e) => toast(`Something went wrong: ${describe(e.reason)}`, "error"));

createRoot(document.getElementById("root")!, {
  // Only reached when <Crash> itself fails; React then unmounts everything.
  onUncaughtError: (error, info) => window.__ponderFatal?.(error, info.componentStack),
}).render(
  <StrictMode>
    <Crash>
      <App />
    </Crash>
  </StrictMode>,
);
