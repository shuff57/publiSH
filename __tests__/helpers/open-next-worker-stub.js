// Stand-in for .open-next/worker.js (build output) so tests can import custom-worker.js without a build.
const worker = { fetch: async () => new Response('app') };
export default worker;
