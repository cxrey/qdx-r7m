import { statusText } from '../messageText';

/** What the website says about one of the user's markets that has no result; nothing while it is simply open. */
export default function MarketStatus({ fact, className = '' }) {
  const text = statusText(fact);
  return text ? <div data-market-status className={`text-[11px] text-amber-300 whitespace-normal ${className}`}>{text}</div> : null;
}
