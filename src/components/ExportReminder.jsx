/** ExportReminder.jsx — shown on every tab once something that the user entered has been in no export for 7 days. */
import { useState } from 'react';
import { dayText } from '../formatters';

export default function ExportReminder({ reminder, onExport }) {
  const [hidden, setHidden] = useState(false); // until the app is opened again
  if (!reminder || hidden) return null;
  return (
    <div role="status" className="flex items-center gap-4 px-4 py-2 bg-amber-900/30 border-b border-amber-800/60 text-xs text-amber-200">
      <span>
        {reminder.last == null
          ? 'You have never exported your data. It exists only in this browser.'
          : `You have saved things since your last export on ${dayText(reminder.last)}. They exist only in this browser.`}
      </span>
      <button onClick={onExport} className="px-2.5 py-1 rounded bg-amber-700/60 hover:bg-amber-700 text-amber-50 font-medium whitespace-nowrap">Export now</button>
      <button onClick={() => setHidden(true)} className="text-amber-300/80 hover:text-amber-100 underline whitespace-nowrap">Not now</button>
    </div>
  );
}
