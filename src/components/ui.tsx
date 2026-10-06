import clsx from "clsx";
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
