import { useSyncExternalStore } from 'react';
import { onSettingKept, whyNotKept } from '../keptSettings';

/** Row 30, beside a control: that the browser did not store its last change. `label`: what was changed. */
export default function NotSaved({ setting, label, className = '' }) {
  const reason = useSyncExternalStore(onSettingKept, () => whyNotKept(setting));
  return reason && (
    <div role="status" data-not-saved className={`text-xs text-amber-300 ${className}`}>
      {label}: Not saved. {reason} This change is lost when you close the app.
    </div>
  );
}
