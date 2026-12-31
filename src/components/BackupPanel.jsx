/** BackupPanel.jsx — export and import of everything the user saved. */
import { useRef, useState } from 'react';
import { LAST_EXPORT_KEY } from '../keptSettings';
import NotSaved from './NotSaved';

const count = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** What an import did, in words. */
function describe(result) {
  if (!result.ok) return result.error;
  const added = [
    result.versions && `${count(result.versions, 'estimate')}${result.markets ? ` (${count(result.markets, 'new market')})` : ''}`,
    result.outcomes && count(result.outcomes, 'outcome'),
    result.journal && count(result.journal, 'journal entry', 'journal entries'),
    result.journalCompleted && `missing details of ${count(result.journalCompleted, 'journal entry', 'journal entries')}`,
    result.positions && count(result.positions, 'position'),
    result.settings === 'added' && 'settings',
    result.other && count(result.other, 'older item'),
  ].filter(Boolean);
  return [
    added.length > 0
      ? `Added ${added.join(', ')}. Nothing that was here was replaced or removed.`
      : result.differing === 0 && result.settings !== 'kept' && result.skipped === 0
        ? 'Everything in this file was already here.'
        : 'Nothing was added.',
    result.differing > 0 && (result.differing === 1
      ? '1 result here differs from the one in the file and was kept.'
      : `${result.differing.toLocaleString()} results here differ from those in the file and were kept.`),
    result.settings === 'kept' && 'Your settings here differ from those in the file and were kept.',
    result.skipped > 0 && `${count(result.skipped, 'item')} in the file could not be read and ${result.skipped === 1 ? 'was' : 'were'} skipped.`,
  ].filter(Boolean).join(' ');
}

/** `backup`: from useBackup. */
export default function BackupPanel({ backup }) {
  const input = useRef(null);
  const [result, setResult] = useState(null);
  const { any, last, kept, exportNow, importFile } = backup;
  const button = 'px-3 py-1.5 rounded border border-gray-700 text-xs text-gray-300 hover:text-gray-100 disabled:opacity-50 whitespace-nowrap';

  const pick = async (e) => {
    const [file] = e.target.files;
    if (!file) return;
    setResult(await importFile(file));
    if (input.current) input.current.value = ''; // so that the same file can be picked again
  };

  return (
    <section className="rounded-lg border border-[#1f2937] bg-[#111827] p-3 flex flex-wrap items-start justify-between gap-3">
      <div className="text-[11px] text-gray-500 max-w-3xl space-y-1">
        <h3 className="text-xs font-semibold text-gray-400 uppercase">Your saved data</h3>
        <p>
          Your estimates with every version, your journal, positions and settings are stored only in this browser. Export writes all
          of it to one file. Import adds what is missing here, and never deletes or doubles anything.
        </p>
        <p>
          {last ? `Last export: ${new Date(last).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : 'Never exported.'}
          {kept === true && ' This browser has agreed to keep your data permanently.'}
          {kept === false && ' This browser has not agreed to keep your data permanently, so it may clear it when space runs low.'}
        </p>
        <NotSaved setting={LAST_EXPORT_KEY} label="Date of the last export" />
        {result && <p role="status" className={result.ok ? 'text-emerald-400' : 'text-amber-400'}>{describe(result)}</p>}
      </div>
      <div className="flex gap-2">
        <button onClick={exportNow} disabled={!any} className={button}>Export</button>
        <button onClick={() => input.current.click()} className={button}>Import</button>
        <input ref={input} type="file" accept="application/json,.json" aria-label="Import a file" onChange={pick} className="hidden" />
      </div>
    </section>
  );
}
