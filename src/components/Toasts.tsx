import clsx from "clsx";
import { dismiss, useToasts } from "../lib/toast";

export function Toasts() {
  const toasts = useToasts((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-2" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.tone === "error" ? "alert" : undefined}
          title="Click to dismiss"
          onClick={() => dismiss(t.id)}
          className={clsx(
            "pointer-events-auto max-w-md select-text rounded-xl border border-stroke bg-popover px-3.5 py-2 text-xs shadow-popover backdrop-blur-xl [animation:rise_200ms_var(--ease-out)]",
            t.tone === "error" && "text-danger",
          )}
        >
          {t.message}
        </div>
      ))}
    </div>
  );
}
