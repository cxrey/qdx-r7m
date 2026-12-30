/**
 * PopUps.jsx — a strip at the bottom of the window. It takes its place from the
 * table above it, so it covers nothing.
 */
import { useEffect, useRef, useState } from 'react';

const SECONDS = 20;

/** Closes itself after 20 seconds in which the tab was visible and the mouse was not on the strip. */
function PopUp({ popup, paused, onOpen, onShowHistory, onClose }) {
  const { kind, items, text, stays } = popup;
  const left = useRef(SECONDS);
  useEffect(() => { left.current = SECONDS; }, [items.length]);
  useEffect(() => {
    if (stays || paused) return undefined;
    const timer = setInterval(() => {
      if (document.hidden) return;
      left.current -= 1;
      if (left.current <= 0) onClose(kind);
    }, 1000);
    return () => clearInterval(timer);
  }, [stays, paused, kind, onClose]);

  const { market } = items[0];
  const open = () => { onClose(kind); onOpen(market); };
  return (
    <div data-pop-up className="flex items-center gap-4 px-4 py-2 border-t border-gray-800">
      {items.length === 1
        ? <button onClick={open} data-pop-up-text title="Open this market" className="flex-1 min-w-0 text-left hover:text-white hover:underline">{text}</button>
        : <span data-pop-up-text className="flex-1 min-w-0">{text}</span>}
      {items.length > 1 && <button onClick={() => { onClose(kind); onShowHistory(); }} className="px-2.5 py-1 rounded bg-gray-700 hover:bg-gray-600 text-xs font-medium whitespace-nowrap">Show</button>}
      <button onClick={() => onClose(kind)} aria-label="Close this message" className="text-gray-400 hover:text-gray-100 leading-none">✕</button>
    </div>
  );
}

/** `onOpen`: (marketId) => void */
export default function PopUps({ popups, ...actions }) {
  const [paused, setPaused] = useState(false);
  return (
    <div
      data-pop-ups role="status" className="shrink-0 bg-gray-900 text-sm text-gray-200"
      onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
    >
      {popups.map((popup) => <PopUp key={popup.kind} popup={popup} paused={paused} {...actions} />)}
    </div>
  );
}
