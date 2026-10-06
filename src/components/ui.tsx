import clsx from "clsx";
import { useEffect, useRef } from "react";
import { glyphs } from "../lib/keys";

/** Square ghost button used across the chrome. */
export function IconButton({
  label,
  shortcut,
  active,
  disabled,
  onClick,
  onContextMenu,
  className,
  children,
}: {
  label: string;
  shortcut?: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  onContextMenu?: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      title={shortcut ? `${label}  ${glyphs(shortcut)}` : label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      onContextMenu={
        onContextMenu &&
        ((e) => {
          e.preventDefault();
          onContextMenu();
        })
      }
      className={clsx(
        "grid size-7 shrink-0 place-items-center rounded-lg text-muted transition-colors duration-150",
        "hover:bg-hover hover:text-fg disabled:pointer-events-none disabled:opacity-30",
        active && "glass-control-active text-fg",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Kbd({ shortcut, className }: { shortcut: string; className?: string }) {
  return <kbd className={clsx("font-sans text-[11px] tracking-wide text-faint", className)}>{glyphs(shortcut)}</kbd>;
}

/** Modal glass sheet: <dialog> traps focus and closes on esc. */
export function Sheet({ open, onCancel, label, children, className }: { open: boolean; onCancel: () => void; label: string; children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && !ref.current?.open) ref.current?.showModal();
    if (!open) ref.current?.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className={clsx(
        "m-auto max-w-[calc(100vw-32px)] rounded-2xl border border-stroke bg-popover p-0 text-fg shadow-2xl backdrop-blur-xl backdrop:bg-black/20 open:[animation:fade_150ms_ease-out]",
        className ?? "w-[420px]",
      )}
    >
      {children}
    </dialog>
  );
}

export function Button({ primary, className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return (
    <button
      {...props}
      className={clsx(
        "h-7 rounded-lg px-3 text-xs font-medium transition-colors disabled:opacity-40",
        primary ? "bg-accent-strong text-on-accent enabled:hover:brightness-110" : "bg-raised text-fg enabled:hover:bg-hover",
        className,
      )}
    />
  );
}
