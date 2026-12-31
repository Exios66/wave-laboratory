/**
 * One styled tooltip for everything with a `title`, for the mouse and for keyboard focus.
 * While it shows, the element's `title` moves into the tooltip, so the browser does not draw its
 * own; screen readers still get the text, through `aria-describedby`.
 */

/** Pause before the first tooltip [ms]; moving on to a neighbour shows the next one at once. */
const DELAY_MS = 380;
/** How long a tooltip outlives the pointer, so that the pointer can move onto it [ms]. */
const LINGER_MS = 120;
const GAP = 8;

const KEY = /^(?:(?:Ctrl|Shift|Alt)\+.+|\S)$/;

/** "Undo (Ctrl+Z)" → the text and its shortcut. Other brackets stay part of the text. */
export function splitShortcut(title: string): { text: string; key: string | null } {
  const m = /^(.*\S)\s*\(([^()]+)\)$/s.exec(title);
  return m && KEY.test(m[2]!) ? { text: m[1]!, key: m[2]! } : { text: title, key: null };
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Below the element and centred on it, or above it where there is no room; always on screen. */
export function placeTip(
  anchor: Box,
  tip: { width: number; height: number },
  view: { width: number; height: number },
): { x: number; y: number; above: boolean } {
  const below = anchor.top + anchor.height + GAP;
  const above = below + tip.height + GAP > view.height && anchor.top - GAP - tip.height >= GAP;
  const y = above ? anchor.top - GAP - tip.height : below;
  const fit = (v: number, size: number, max: number) =>
    Math.max(GAP, Math.min(v, max - size - GAP));
  return {
    x: Math.round(fit(anchor.left + anchor.width / 2 - tip.width / 2, tip.width, view.width)),
    y: Math.round(fit(y, tip.height, view.height)),
    above,
  };
}

/** Starts the tooltips; the returned function removes them. */
export function installTooltips(): () => void {
  const tip = document.createElement('div');
  tip.className = 'tooltip';
  tip.id = 'tooltip';
  tip.role = 'tooltip';
  // A popover lies above open dialogs too.
  if ('popover' in tip) tip.popover = 'manual';
  else return () => {};
  document.body.append(tip);

  let anchor: HTMLElement | null = null;
  let title = '';
  let described = false;
  let timer = 0;
  let closedAt = -Infinity;

  // Some titles change while they show, such as a ship's health.
  const changes = new MutationObserver(() => {
    if (!anchor?.title) return;
    title = anchor.title;
    anchor.removeAttribute('title');
    if (tip.matches(':popover-open')) show();
    else tip.textContent = title;
  });

  const release = () => {
    clearTimeout(timer);
    changes.disconnect();
    if (!anchor) return;
    // React may have written a new title in the meantime: that one stays.
    if (!anchor.hasAttribute('title')) anchor.title = title;
    if (described) {
      // Take out this tooltip only; the element may have a description of its own.
      const own = anchor
        .getAttribute('aria-describedby')
        ?.split(' ')
        .filter((id) => id !== tip.id);
      if (own?.length) anchor.setAttribute('aria-describedby', own.join(' '));
      else anchor.removeAttribute('aria-describedby');
    }
    anchor = null;
    if (!tip.matches(':popover-open')) return;
    tip.hidePopover();
    closedAt = performance.now();
  };

  const show = () => {
    if (!anchor?.isConnected) return release();
    const { text, key } = splitShortcut(title);
    tip.replaceChildren(text);
    if (key) {
      const kbd = document.createElement('kbd');
      kbd.textContent = key;
      tip.append(kbd);
    }
    if (!tip.matches(':popover-open')) tip.showPopover();
    const at = placeTip(
      anchor.getBoundingClientRect(),
      { width: tip.offsetWidth, height: tip.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    );
    tip.style.left = `${at.x}px`;
    tip.style.top = `${at.y}px`;
    tip.dataset.above = String(at.above);
  };

  const enter = (target: EventTarget | null) => {
    if (!(target instanceof Element)) return;
    if (tip.contains(target) || (anchor && anchor.contains(target))) {
      if (tip.matches(':popover-open')) clearTimeout(timer);
      return;
    }
    const next = target.closest<HTMLElement>('[title]');
    if (!next?.title) return;
    release();
    anchor = next;
    title = next.title;
    next.removeAttribute('title');
    described = next.ariaLabel !== title;
    if (described) {
      const own = next.getAttribute('aria-describedby');
      next.setAttribute('aria-describedby', own ? `${own} ${tip.id}` : tip.id);
    }
    tip.textContent = title;
    changes.observe(next, { attributeFilter: ['title'] });
    timer = window.setTimeout(show, performance.now() - closedAt < 300 ? 0 : DELAY_MS);
  };

  const leave = (to: EventTarget | null) => {
    if (!anchor || (to instanceof Node && (anchor.contains(to) || tip.contains(to)))) return;
    clearTimeout(timer);
    if (tip.matches(':popover-open')) timer = window.setTimeout(release, LINGER_MS);
    else release();
  };

  const stop = new AbortController();
  const on = { signal: stop.signal, capture: true, passive: true };
  document.addEventListener(
    'pointerover',
    (e) => e.pointerType !== 'touch' && e.buttons === 0 && enter(e.target),
    on,
  );
  document.addEventListener('pointerout', (e) => leave(e.relatedTarget), on);
  document.addEventListener(
    'focusin',
    (e) => (e.target as Element).matches(':focus-visible') && enter(e.target),
    on,
  );
  document.addEventListener('focusout', release, on);
  document.addEventListener('pointerdown', release, on);
  document.addEventListener('keydown', release, on);
  window.addEventListener('scroll', release, on);
  window.addEventListener('blur', release, on);
  return () => {
    release();
    stop.abort();
    tip.remove();
  };
}
