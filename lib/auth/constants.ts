// Client-safe constants. Lives in its own file so client components can
// import these without pulling lib/auth/tokens.ts (and its server-only
// getCloudflareContext dependency) into the browser bundle.

export const PASSWORD_RESET_EXPIRY_MINUTES = 30;
export const PASSWORD_RESET_RATE_LIMIT = 5;
export const PASSWORD_RESET_IP_RATE_LIMIT = 20;
