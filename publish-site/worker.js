// publiSH's Worker (publish.lefthanddev.com). The whole site comes from the Worker "publish-demo", the
// platform build with SITE=showcase (lib/showcase.ts in the main repo), through the DEMO service
// binding: publiSH's own pages, the template demos and their viewer. This Worker only keeps the
// addresses of the first, static publiSH site working.
const worker = {
  async fetch(request, env) {
    const url = new URL(request.url);
    const to = (path) => Response.redirect(new URL(path, url).href, 301);
    if (url.pathname === '/gallery' || url.pathname === '/gallery/') return to('/templates');
    if (url.pathname === '/view' || url.pathname === '/view/') {
      const t = url.searchParams.get('t');
      return to(t && /^[a-z0-9-]{1,40}$/.test(t) ? `/demo/${t}/view` : '/templates');
    }
    if (url.pathname === '/' && url.searchParams.has('template')) {
      const t = url.searchParams.get('template');
      return to(t && /^[a-z0-9-]{1,40}$/.test(t) ? `/start?template=${t}` : '/start');
    }
    return env.DEMO.fetch(request);
  },
};

export default worker;
