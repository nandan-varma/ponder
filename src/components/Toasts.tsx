import clsx from "clsx";
import { useToasts } from "../lib/toast";

export function Toasts() {
  const toasts = useToasts((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-2" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={clsx(
            "max-w-md rounded-xl border border-stroke bg-popover px-3.5 py-2 text-xs shadow-[0_12px_32px_-8px_rgb(0_0_0/0.45)] backdrop-blur-xl [animation:rise_200ms_var(--ease-out)]",
            t.tone === "error" && "text-danger",
          )}
        >
          {t.message}
        </div>
      ))}
    </div>
  );
}
