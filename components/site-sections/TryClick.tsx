import { getD1 } from '@/lib/db';
import { tryPickFor } from '@/lib/try-render';
import { CLICK_PATH } from '@/lib/try-tests';

/**
 * A try-it test's click counter (lib/try-tests.ts), only on a page load the Worker picked a version for. On the first
 * click on a link or a button it sends the page's signed token once, and never again in that page load. It sets and
 * reads nothing in the browser (no cookie, no storage); the token says only which test, version and day.
 */
export function tryClickScript(token: string): string {
  return `(function(){var t=${JSON.stringify(token)},p=location.pathname,s=0;document.addEventListener('click',function(e){if(s||location.pathname!==p)return;var n=e.target;var el=n&&n.closest&&n.closest('a[href],button,[role=button],input[type=submit]');if(!el)return;s=1;try{navigator.sendBeacon(${JSON.stringify(CLICK_PATH)},t)}catch(x){}},true)})();`;
}

export default async function TryClick({ pageKey }: { pageKey: string }) {
  const pick = await tryPickFor(getD1(), pageKey);
  if (!pick?.token) return null;
  return <script id="try-click" dangerouslySetInnerHTML={{ __html: tryClickScript(pick.token) }} />;
}
