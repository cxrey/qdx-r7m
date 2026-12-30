import { downloadOpenMarkets } from './openMarkets';

// The page ends the Worker to stop a download
self.onmessage = async ({ data: { parts } }) => {
  const end = await downloadOpenMarkets(parts, (page) => self.postMessage({ page }));
  self.postMessage({ end });
};
