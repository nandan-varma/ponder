import { useEffect, useState } from "react";

/**
 * `active`, but only once it has stayed true for `delay` ms; false again immediately when
 * it turns off. Keeps spinners off the screen for work that routinely finishes in a frame.
 */
export function useDelayed(active: boolean, delay = 150): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) return setShown(false);
    const t = setTimeout(() => setShown(true), delay);
    return () => clearTimeout(t);
  }, [active, delay]);
  return shown;
}
