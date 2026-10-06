import clsx from "clsx";
import { PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { useEffect, useRef, type RefObject } from "react";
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
  return <kbd className={clsx("font-sans text-caption tracking-wide text-faint", className)}>{glyphs(shortcut)}</kbd>;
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

/**
 * Focusable pane splitter. Arrow keys call `onStep` with ±10px (±50 with shift): positive is right
 * for a vertical bar, down for a horizontal one. Pointer dragging stays with the caller.
 */
export function Splitter({
  label,
  value,
  min,
  max,
  horizontal,
  onStep,
  className,
  ...pointer
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  horizontal?: boolean;
  onStep: (delta: number) => void;
  className: string;
  children?: React.ReactNode;
} & Pick<React.HTMLAttributes<HTMLDivElement>, "onMouseDown" | "onPointerDown" | "onDoubleClick" | "onClick">) {
  const keys: Record<string, number> = horizontal ? { ArrowUp: -1, ArrowDown: 1 } : { ArrowLeft: -1, ArrowRight: 1 };
  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation={horizontal ? "horizontal" : "vertical"}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onKeyDown={(e) => {
        const dir = keys[e.key];
        if (!dir) return;
        e.preventDefault();
        e.stopPropagation();
        onStep(dir * (e.shiftKey ? 50 : 10));
      }}
      className={className}
      {...pointer}
    />
  );
}

/** dnd-kit sensors for sortable chrome: a small activation distance keeps plain clicks as clicks. */
export function useSortSensors() {
  return useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
}

/**
 * Scrolls the item at `index` into view as the keyboard moves the cursor, and moves focus to it when
 * focus was already on an item (`role`) in `scroller`, leaving search and rename inputs alone.
 */
export function useFollowCursor(
  scroller: RefObject<HTMLElement | null>,
  cursor: string | undefined,
  index: number,
  scrollTo: () => void,
  role: string,
  renaming: boolean,
) {
  useEffect(() => {
    if (index < 0) return;
    const focused = scroller.current?.contains(document.activeElement) && document.activeElement?.getAttribute("role") === role;
    scrollTo();
    if (!focused || renaming) return;
    const frame = requestAnimationFrame(() =>
      Array.from(scroller.current?.querySelectorAll<HTMLElement>(`[role=${role}]`) ?? [])
        .find((el) => el.dataset.path === cursor)
        ?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
    // Not on every listing refresh: only when the cursor or its position changes.
  }, [cursor, index, renaming]);
}
