/** Bars.jsx — under the top of the app, on every tab: what keeps all of it from working as usual. */
import { useEffect, useState } from 'react';
import { useNow } from '../hooks/useNow';
import { pauseText } from '../utils/dataStatus';

function Bar({ text, children }) {
  return (
    <div role="status" data-bar className="shrink-0 flex items-center justify-between gap-4 px-4 py-2 bg-amber-950/60 border-b border-amber-800/60 text-sm text-amber-200">
      <span data-bar-text>{text}</span>
      {children}
    </div>
  );
}

const PROBE_MS = 30_000;
const PROBE_AGAIN_MS = 10_000; // what is over by then is not said
const PROBE_DOWN_MS = 5_000;

/** Row 24: whether the server that the app itself comes from answers. Any answer will do. */
export function OwnServerBar() {
  const [down, setDown] = useState(false);
  useEffect(() => {
    let ended = false;
    let failures = 0;
    let timer = null;
    const probe = async () => {
      // Without a network the top says so, and with no one to see it there is nothing to say
      if (!document.hidden && navigator.onLine !== false) {
        try {
          await fetch('/', { method: 'HEAD', cache: 'no-store' });
          failures = 0;
        } catch { failures++; }
        if (ended) return;
        setDown(failures > 1);
      }
      timer = setTimeout(probe, failures === 0 ? PROBE_MS : failures === 1 ? PROBE_AGAIN_MS : PROBE_DOWN_MS);
    };
    timer = setTimeout(probe, PROBE_MS);
    return () => { ended = true; clearTimeout(timer); };
  }, []);
  return down && <Bar text="This app's own server does not answer. Start the app again. Until then only live prices can update." />;
}

const clock = (ms) => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/**
 * Row 25: the website asked for fewer requests. The app goes on by itself when
 * the pause ends; only a list that was refused while Auto is off waits for the user.
 *
 * @param {object} pauses — from usePauses
 * @param {boolean} refused — whether the last load of the market list was
 */
export function PauseBar({ pauses, refused, enabled, getNextAt, onTry, trying }) {
  const now = useNow(1_000);
  const text = pauses.any ? pauseText({ ...pauses, enabled, nextAt: getNextAt?.() ?? null, now }) : null;
  if (!text && (!refused || enabled)) return null;
  const left = pauses.any ? Math.max(pauses.booksUntil, pauses.listUntil) - now : 0;
  return (
    <Bar text={text ?? 'Polymarket asked for fewer requests. You can refresh the market list again now.'}>
      <button onClick={onTry} disabled={left > 0 || trying} className="shrink-0 px-2.5 py-1 rounded border border-amber-700 text-xs tabular-nums hover:bg-amber-900/60 disabled:opacity-60 disabled:hover:bg-transparent">
        {left > 0 ? `Try now (${clock(left)})` : 'Try now'}
      </button>
    </Bar>
  );
}
