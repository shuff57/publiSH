// For a short while after a deploy (a minute or more on some edges), a page from the new version can ask
// the edge for one of its script or style files before every edge serves that version. A missing script
// makes Next.js show "Application error", a missing stylesheet leaves the page unstyled, until the
// visitor reloads. This tiny script, inlined at the top of every page (app/layout.tsx),
// does that reload for them, once: never twice within 30 seconds, and never when the browser
// will not let it remember that it already tried (so it can never loop). When the failure comes from
// clicking a link (the page changes without a full load), it goes to that link instead of reloading
// the page the visitor was leaving.
//
// Plain ES5 in a string: it runs before the page's own scripts, without them.
export const CHUNK_RECOVERY_JS = `(function () {
  var KEY = '3d4u.chunkReload', WAIT = 30000, pending = null;
  addEventListener('click', function (ev) {
    var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    if (a && a.origin === location.origin) pending = { href: a.href, at: Date.now() };
  }, true);
  function isChunkError(e) {
    if (!e) return false;
    var name = e.name || '', msg = String(e.message || e);
    return name === 'ChunkLoadError' ||
      /Loading (CSS )?chunk [\\w\\/.-]+ failed|Failed to load chunk|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(msg);
  }
  function recover() {
    try {
      var last = Number(sessionStorage.getItem(KEY)) || 0;
      if (Date.now() - last < WAIT) return;
      sessionStorage.setItem(KEY, String(Date.now()));
    } catch (_) {
      return;
    }
    if (pending && Date.now() - pending.at < 10000 && pending.href !== location.href) location.assign(pending.href);
    else location.reload();
  }
  addEventListener('error', function (ev) {
    var t = ev.target;
    // A page script, or a stylesheet (an edge on the old version answers with an HTML page instead).
    if (t && (t.tagName === 'SCRIPT' || t.tagName === 'LINK') && /\\/_next\\/static\\//.test(t.src || t.href || '')) return recover();
    if (isChunkError(ev.error)) recover();
  }, true);
  addEventListener('unhandledrejection', function (ev) {
    if (isChunkError(ev.reason)) recover();
  });
})();`;
