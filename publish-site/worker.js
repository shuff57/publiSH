// publiSH's Worker (publish.lefthanddev.com). The whole site comes from the Worker "publish-demo", the
// platform build with SITE=showcase (lib/showcase.ts in the main repo), through the DEMO service
// binding. This Worker keeps the old site's addresses working and checks the source of Stripe deliveries.

// Stripe's published webhook source IPs (https://stripe.com/files/ips/ips_webhooks.json).
const STRIPE_WEBHOOK_IPS = new Set([
  '3.18.12.63', '3.69.109.8', '3.120.168.93', '3.130.192.231', '13.235.14.237',
  '13.235.122.149', '18.211.135.69', '35.154.171.200', '35.157.207.129', '52.15.183.38',
  '54.88.130.119', '54.88.130.237', '54.187.174.169', '54.187.205.235', '54.187.216.72',
]);

const worker = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/publish/stripe-connect') {
      const forwarded = new Request(request);
      forwarded.headers.delete('x-publish-stripe-ingress');
      // CF-Connecting-IP comes from the edge. A same-zone Worker subrequest can alter it.
      if (url.origin === 'https://publish.lefthanddev.com' && !request.headers.has('cf-worker') &&
        STRIPE_WEBHOOK_IPS.has(request.headers.get('cf-connecting-ip') ?? '')) {
        forwarded.headers.set('x-publish-stripe-ingress', '1');
      }
      return env.DEMO.fetch(forwarded);
    }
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
