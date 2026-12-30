/** Price.jsx — the price of a side in whatever state it is, with a sentence that explains it as its title. */
import { priceNow } from '../priceMemory';

/** Its text; `small`: the class of what comes after the price itself. */
export function PriceText({ price: { main, note, time }, small = 'text-xs font-normal text-gray-400' }) {
  return <>{main}{note && <>{' '}<span className={small}>{note}</span></>}{time && <>{' '}<span className={`${small} whitespace-nowrap`}>{time}</span></>}</>;
}

export default function Price({ market, side, small, ...rest }) {
  const price = priceNow(market, side);
  return <span title={price.hover} {...rest}><PriceText price={price} small={small} /></span>;
}
