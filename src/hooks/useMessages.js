import { useEffect, useSyncExternalStore } from 'react';
import { messages } from '../messages';

/** What the app has to say: { popups, list, unread }. See messages.js. */
export function useMessages() {
  useEffect(() => messages.start(), []);
  return useSyncExternalStore(messages.listen, messages.getState);
}
