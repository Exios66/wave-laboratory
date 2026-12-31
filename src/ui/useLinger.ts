import { useEffect, useState } from 'react';

/** How long a closing overlay stays to fade out [ms]: `--motion-fast` in motion.css and a little. */
export const LEAVE_MS = 170;

/** `open`, but true for a moment longer, so that what closes can be seen leaving. */
export function useLinger(open: boolean, ms = LEAVE_MS): boolean {
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);
  useEffect(() => {
    if (open) return;
    const id = setTimeout(() => setShown(false), ms);
    return () => clearTimeout(id);
  }, [open, ms]);
  return open || shown;
}
