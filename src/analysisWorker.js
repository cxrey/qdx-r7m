import { processMarkets } from './processMarkets';

self.onmessage = function(e) {
  const { type, requestId } = e.data;

  if (type === 'PROCESS_ALL') {
    try {
      self.postMessage({ type: 'COMPLETE', markets: processMarkets(e.data.markets), requestId });
    } catch (err) {
      self.postMessage({ type: 'ERROR', message: err.message, requestId });
    }
  }
};
