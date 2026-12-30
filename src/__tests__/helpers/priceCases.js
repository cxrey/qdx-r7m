/**
 * Every state a price can be in, with what has to be on screen for Yes and for
 * No: the text, and what the pointer has to show. `last`: the last trade of Yes.
 */
const wide = { bid: 0.02, ask: 0.445 };
export const PRICE_CASES = [
  { id: 1101, name: '1: close together', bid: 0.11, ask: 0.13, last: 0.5, yes: ['12.0¢', '10¢'], no: ['88.0¢', '10¢'], reliable: true },
  { id: 1102, name: '1: exactly 10c apart', bid: 0.25, ask: 0.35, yes: ['30.0¢', '10¢'], no: ['70.0¢', '10¢'], reliable: true },
  { id: 1103, name: '2: far apart, traded', ...wide, last: 0.02, yes: ['2¢ last trade', '2¢ to 44.5¢'], no: ['98¢ last trade', '55.5¢ to 98¢'] },
  { id: 1104, name: '3: far apart, never traded', ...wide, yes: ['2¢ to 44.5¢', '10¢'], no: ['55.5¢ to 98¢', '10¢'] },
  { id: 1105, name: '3: just over 10c apart', bid: 0.25, ask: 0.351, yes: ['25¢ to 35.1¢', '10¢'], no: ['64.9¢ to 75¢', '10¢'] },
  { id: 1106, name: '4: only sellers, traded', ask: 0.25, last: 0.07, yes: ['below 25¢', '7¢'], no: ['above 75¢', '93¢'] },
  { id: 1107, name: '4: only sellers, never traded', ask: 0.25, yes: ['below 25¢', 'no trade'], no: ['above 75¢', 'no trade'] },
  { id: 1108, name: '4: only buyers, traded', bid: 0.78, last: 0.9, yes: ['above 78¢', '90¢'], no: ['below 22¢', '10¢'] },
  { id: 1109, name: '4: only buyers, never traded', bid: 0.78, yes: ['above 78¢', 'no trade'], no: ['below 22¢', 'no trade'] },
  { id: 1110, name: '5: no offers, traded', last: 0.07, yes: ['7¢ last trade', 'nobody'], no: ['93¢ last trade', 'nobody'] },
  { id: 1111, name: '5: no offers, never traded', yes: ['no price', 'nobody'], no: ['no price', 'nobody'] },
];
/** The fields of the website's market for a case. Its own `outcomePrices` is the midpoint, with 0 and 1 for a side without offers. */
export const listedAs = ({ bid, ask, last }) => {
  const middle = ((bid ?? 0) + (ask ?? 1)) / 2;
  return { bestBid: bid, bestAsk: ask ?? 1, lastTradePrice: last, outcomePrices: JSON.stringify([String(middle), String(1 - middle)]) };
};
/** Its order book of Yes, or of No. */
export const bookAs = ({ bid, ask }, side = 'YES') => {
  const level = (price) => (price == null ? [] : [{ price: String(Number(price.toFixed(4))), size: '100' }]);
  return side === 'YES' ? { bids: level(bid), asks: level(ask) } : { bids: level(ask == null ? null : 1 - ask), asks: level(bid == null ? null : 1 - bid) };
};
