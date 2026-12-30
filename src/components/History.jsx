/** History.jsx — the button with the number of unread messages, and the list it opens. */
import { useEffect, useRef } from 'react';
import { whenText } from '../formatters';

/** When the results of the user's markets were last checked. */
function checkedText({ any, checkedAt, failed }) {
  if (!any) return null;
  if (checkedAt == null) return failed ? 'Your markets could not be checked yet.' : null;
  return `${failed ? 'Not checked since' : 'Checked at'} ${whenText(checkedAt)}`;
}

/**
 * @param {object[]} list — the messages, the newest first
 * @param {number} unread
 * @param {boolean} open
 * @param {function} onToggle — (open) => void
 * @param {function} onOpen — (marketId) => void
 * @param {object} results — from useResultWatch
 */
export default function History({ list, unread, open, onToggle, onRead, onOpen, results }) {
  const ref = useRef(null);
  useEffect(() => { if (open && unread > 0) onRead(); }, [open, unread, onRead]);
  useEffect(() => {
    if (!open) return undefined;
    const onPress = (e) => { if (!ref.current?.contains(e.target)) onToggle(false); };
    const onKey = (e) => { if (e.key === 'Escape') onToggle(false); };
    document.addEventListener('mousedown', onPress);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onPress); document.removeEventListener('keydown', onKey); };
  }, [open, onToggle]);

  const checked = checkedText(results);
  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => onToggle(!open)} aria-expanded={open}
        title="What happened to the markets you hold, estimated or recorded in your journal"
        className={`px-3 py-1 rounded text-xs font-medium transition-colors flex items-center gap-1.5 border ${open ? 'bg-gray-700 text-white border-gray-600' : 'bg-gray-800 text-gray-400 border-gray-700 hover:text-gray-200 hover:border-gray-600'}`}
      >
        History
        {unread > 0 && <span className="bg-emerald-600 text-white text-[9px] px-1 rounded-full">{unread}</span>}
      </button>
      {open && (
        <div data-history className="absolute right-0 top-full mt-2 z-50 w-[28rem] max-w-[90vw] max-h-[70vh] overflow-y-auto rounded-lg border border-gray-700 bg-gray-900 shadow-xl text-sm">
          {checked && <div data-history-checked className="px-4 py-2 border-b border-gray-800 text-xs text-gray-400">{checked}</div>}
          {list.length === 0 && <div className="px-4 py-6 text-center text-gray-500">Nothing yet.</div>}
          {list.map((entry) => (
            <div key={entry.id} data-history-entry className="px-4 py-2 border-b border-gray-800 last:border-0">
              <div className="text-[10px] text-gray-500">{whenText(entry.at)}</div>
              {entry.market
                ? <button onClick={() => { onToggle(false); onOpen(entry.market); }} data-history-text title="Open this market" className="text-left text-gray-200 hover:text-white hover:underline">{entry.text}</button>
                : <span data-history-text className="text-gray-200">{entry.text}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
