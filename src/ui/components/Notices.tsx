import { useEffect, useState } from 'react';
import { useLab, type Notice } from '../store';
import { LEAVE_MS } from '../useLinger';
import { Icon } from './icons';

function NoticeItem({ notice }: { notice: Notice }) {
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => useLab.getState().dismissNotice(notice.id), LEAVE_MS);
    return () => clearTimeout(t);
  }, [leaving, notice.id]);
  return (
    <li className={`notice notice--${notice.tone}`} data-leaving={leaving || undefined}>
      <p>{notice.message}</p>
      <button
        type="button"
        className="btn btn--ghost btn--icon"
        aria-label="Dismiss notification"
        onClick={() => setLeaving(true)}
      >
        <Icon name="close" size={16} />
      </button>
      {/* The line that runs out is the timer: it waits while the pointer or focus is on a message. */}
      {notice.tone !== 'error' && (
        <span className="notice__life" aria-hidden="true" onAnimationEnd={() => setLeaving(true)} />
      )}
    </li>
  );
}

/** Polite live region for status messages (errors are announced assertively). */
export function Notices() {
  const notices = useLab((s) => s.notices);
  const hasError = notices.some((n) => n.tone === 'error');
  return (
    <ul
      className="notices"
      aria-live={hasError ? 'assertive' : 'polite'}
      aria-label="Notifications"
    >
      {notices.map((n) => (
        <NoticeItem key={n.id} notice={n} />
      ))}
    </ul>
  );
}
