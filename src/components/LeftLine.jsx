/** LeftLine.jsx — above the table: which markets left a list of 50 or fewer, and why. */
import { useState } from 'react';
import { whenText } from '../formatters';

/** One market that left: its question, which opens it, and why. */
export function LeftMarket({ market: { id, question, reason }, onOpen }) {
  return <><button onClick={() => onOpen(id)} title="Open this market" className="text-left text-gray-200 hover:text-white hover:underline">{question}</button>: {reason}</>;
}

/**
 * Its place stays empty while there is nothing to say, so that the rows do not
 * move under the mouse when there is.
 * @param {object[]} left — { id, question, at, reason }, the newest first
 */
export default function LeftLine({ left, onOpen, onClose }) {
  const [open, setOpen] = useState(false);
  const shown = left.length > 0;
  return (
    <div className="shrink-0 border-b border-gray-800 bg-gray-900 text-xs text-gray-300">
      <div role="status" data-left-line className="flex items-center gap-3 px-4 h-7">
        {shown && (
          <>
            <span>{left.length === 1 ? '1 market' : `${left.length} markets`} left this list since {whenText(Math.min(...left.map((m) => m.at)))}.</span>
            <button onClick={() => setOpen(!open)} aria-expanded={open} className="underline hover:text-white">{open ? 'Hide why' : 'Show why'}</button>
            <button onClick={() => { setOpen(false); onClose(); }} aria-label="Close this line" className="ml-auto text-gray-400 hover:text-gray-100 leading-none">×</button>
          </>
        )}
      </div>
      {shown && open && (
        <ul className="px-4 pb-2 max-h-40 overflow-y-auto space-y-1">
          {left.map((market) => <li key={market.id} data-left-market><LeftMarket market={market} onOpen={onOpen} /></li>)}
        </ul>
      )}
    </div>
  );
}
