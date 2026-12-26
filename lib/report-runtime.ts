import { publishLoginEnv } from './publish-login';
import { siteContactScope } from './publish-login-sites';

/** Scoped boards use staging bindings; normal boards keep each caller's existing environment precedence. */
export function reportRuntimeEnv(normal: Record<string, unknown>): Record<string, unknown> {
  const env = publishLoginEnv();
  return siteContactScope(env).active ? env : normal;
}
