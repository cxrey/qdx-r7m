/**
 * Turns off what React's development build writes to the Performance panel of
 * the browser. For that it compares the old and the new props of every component
 * it draws. Each row of the table has the whole list of markets in its props, and
 * a refresh replaces every market: that took gigabytes, until the tab was killed.
 *
 * React looks for console.timeStamp once, when it loads, and writes nothing
 * without it. So main.jsx imports this file before React.
 *
 * To profile, open the app with ?profile at the end of the address.
 */
if (import.meta.env.DEV && !new URLSearchParams(location.search).has('profile')) {
  console.timeStamp = undefined;
}
