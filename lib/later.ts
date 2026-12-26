// Work that finishes after the answer is sent: handed to the Worker's ctx.waitUntil at once (before the caller awaits
// anything), so the Worker keeps running until it is done. Never throws; a failure is the job's own business. Outside a
// Worker (tests, next dev with no context) the job just runs.
import { getCloudflareContext } from '@opennextjs/cloudflare';

export function later<T>(job: Promise<T>): Promise<T | undefined> {
  const quiet = job.catch(() => undefined);
  try {
    getCloudflareContext().ctx.waitUntil(quiet);
  } catch {}
  return quiet;
}
