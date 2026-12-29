import { useCallback, useEffect, useState } from 'react';
import { exportData, exportFileName, exportReminder, hasSavedData, importData, lastExport, markExported, onExported } from '../backup';
import { onEstimatesChange } from '../estimates';
import { onJournalChange } from '../KellyEngine';
import { onManualPositionsChange } from '../PortfolioEngine';

const look = () => ({ any: hasSavedData(), last: lastExport(), reminder: exportReminder() });

/**
 * Ask the browser not to clear this app's storage when it needs space.
 * @returns {Promise<boolean>} whether it agreed
 */
async function askToKeepStorage() {
  try {
    return await navigator.storage.persisted() || await navigator.storage.persist();
  } catch {
    return false; // older browsers, and pages not served over https
  }
}

/** Hands the browser one file with everything the user saved. */
function exportNow() {
  const url = URL.createObjectURL(new Blob([exportData()], { type: 'application/json' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: exportFileName() });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  markExported();
}

/**
 * Protects what the user saved: export, import, the reminder to export, and permanent storage.
 *
 * @param {function} connectWallet — called with the wallet of an imported file when none was connected here
 * @returns {{ any: boolean, last: number|null, reminder: object|null, kept: boolean|null, exportNow: function, importFile: function }}
 *   any: whether something is saved; last: time of the last export; reminder: see exportReminder;
 *   kept: whether the browser keeps the storage permanently, null until it was asked
 */
export function useBackup(connectWallet) {
  const [state, setState] = useState(look);
  const [kept, setKept] = useState(null);

  useEffect(() => {
    const update = () => setState((prev) => {
      const next = look();
      return JSON.stringify(next) === JSON.stringify(prev) ? prev : next;
    });
    const stops = [onEstimatesChange, onJournalChange, onManualPositionsChange, onExported].map((on) => on(update));
    const timer = setInterval(update, 60_000); // days pass, and positions are added
    return () => { clearInterval(timer); stops.forEach((stop) => stop()); };
  }, []);

  // Some browsers ask the user, so not before there is something to keep
  useEffect(() => { if (state.any) askToKeepStorage().then(setKept); }, [state.any]);

  const importFile = useCallback(async (file) => {
    let text;
    try { text = await file.text(); } catch { return { ok: false, error: 'The file could not be read. Nothing was imported.' }; }
    const result = importData(text);
    if (result.wallet) connectWallet(result.wallet);
    return result;
  }, [connectWallet]);

  return { ...state, kept, exportNow, importFile };
}
