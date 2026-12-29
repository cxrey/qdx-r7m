/** ExportReminder.jsx — shown on every tab when the last export is more than 7 days old. */
import { useState } from 'react';

export default function ExportReminder({ reminder, onExport }) {
  const [hidden, setHidden] = useState(false); // until the app is opened again
  if (!reminder || hidden) return null;
  return (
    <div role="status" className="flex items-center gap-4 px-4 py-2 bg-amber-900/30 border-b border-amber-800/60 text-xs text-amber-200">
      <span>
        {reminder.days == null
          ? 'You have not exported your data yet. Your estimates, journal, positions and settings exist only in this browser.'
          : `Your last export was ${reminder.days} days ago. What you saved since then exists only in this browser.`}
      </span>
      <button onClick={onExport} className="px-2.5 py-1 rounded bg-amber-700/60 hover:bg-amber-700 text-amber-50 font-medium whitespace-nowrap">Export now</button>
      <button onClick={() => setHidden(true)} className="text-amber-300/80 hover:text-amber-100 underline whitespace-nowrap">Not now</button>
    </div>
  );
}
