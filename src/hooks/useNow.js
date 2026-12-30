import { useEffect, useState } from 'react';

/** The time (ms), renewed every `every` ms and when the tab is shown again. */
export function useNow(every) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const renew = () => setNow(Date.now());
    const timer = setInterval(renew, every);
    document.addEventListener('visibilitychange', renew);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', renew); };
  }, [every]);
  return now;
}
