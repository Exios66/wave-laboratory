/** Modal dialog built on the native <dialog> element (focus trap, Esc, inert background). */
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useLinger } from '../useLinger';
import { Icon } from './icons';

interface DialogProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}

export function Dialog({ open, title, onClose, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const returnFocus = useRef<Element | null>(null);
  const shown = useLinger(open);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      returnFocus.current = document.activeElement;
      d.showModal();
    } else if (!open && d.open) {
      d.close();
      if (returnFocus.current instanceof HTMLElement) returnFocus.current.focus();
    }
  }, [open]);

  // A press on the dimmed page around it closes it, as Escape does.
  useEffect(() => {
    const d = ref.current;
    if (!open || !d) return;
    const onPointer = (e: PointerEvent) => {
      if (e.target !== d) return;
      const r = d.getBoundingClientRect();
      const inside =
        e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (!inside) onClose();
    };
    d.addEventListener('pointerdown', onPointer);
    return () => d.removeEventListener('pointerdown', onPointer);
  }, [open, onClose]);

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {shown && (
        <>
          <div className="dialog__header">
            <h2 id={titleId}>{title}</h2>
            <button
              type="button"
              className="btn btn--ghost btn--icon"
              aria-label="Close dialog"
              onClick={onClose}
            >
              <Icon name="close" />
            </button>
          </div>
          <div className="dialog__body">{children}</div>
        </>
      )}
    </dialog>
  );
}
