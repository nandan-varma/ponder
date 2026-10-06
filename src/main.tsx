import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { Crash } from "./components/Crash";
import { describe, log } from "./lib/log";
import { toast } from "./lib/toast";
import "./styles.css";

// Errors outside rendering (handlers, timers, promises) don't unmount the UI: log them and say so.
window.addEventListener("error", (e) => {
  log.error("uncaught", e.error ?? e.message);
  toast(`Something went wrong: ${describe(e.error ?? e.message)}`, "error");
});
window.addEventListener("unhandledrejection", (e) => {
  log.error("unhandled rejection", e.reason);
  toast(`Something went wrong: ${describe(e.reason)}`, "error");
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Crash>
      <App />
    </Crash>
  </StrictMode>,
);
