// Saves what the website's chart and list of trades have for the markets of a
// sample: the app reads both when a market is opened or on screen.
//
//   node 01-history.mjs <name>      (right after 01-sample.mjs)
//
// Saves data/<name>.history.json.gz: { [market id]: { history, trades } }
//   history: the chart of Yes the app opens with; trades: the newest 200 (not asked for if nothing was ever traded),
//   without who made them
import { DATA_API, getJson, loadGz, pool, requests, saveGz } from './lib.mjs';

const [name] = process.argv.slice(2);

/** Who traded is nobody's business here: each wallet gets a made-up address, the same one each time, and names, pictures and transactions are left out. */
const wallets = new Map();
function withoutPerson({ side, token_id, condition_id, size, price, timestamp, title, slug, event_slug, outcome, outcome_index, proxy_wallet }) {
  if (!wallets.has(proxy_wallet)) wallets.set(proxy_wallet, `0x${String(wallets.size + 1).padStart(40, '0')}`);
  return { side, token_id, condition_id, size, price, timestamp, title, slug, event_slug, outcome, outcome_index, proxy_wallet: wallets.get(proxy_wallet) };
}
const { markets } = loadGz(`${name}.json.gz`);
const answers = await pool(markets, 12, async ({ market }) => {
  const token = ((market.version === 'v2' ? market.positionIds : JSON.parse(market.clobTokenIds ?? '[]')) ?? [])[0];
  if (!token) return [market.id, { history: [], trades: [] }];
  const history = (await getJson(`${DATA_API}/v2/prices-history?token_id=${token}&bucket_seconds=86400&interval=1m`)).data ?? [];
  const trades = Number(market.volume) > 0 ? (await getJson(`${DATA_API}/v2/trades?condition=${market.conditionId}&limit=200`)).data ?? [] : [];
  return [market.id, { history, trades: trades.map(withoutPerson) }];
});
saveGz(`${name}.history.json.gz`, Object.fromEntries(answers));
console.log({ markets: answers.length, 'with a chart': answers.filter(([, a]) => a.history.length).length, 'with trades': answers.filter(([, a]) => a.trades.length).length, requests: requests.sent });
