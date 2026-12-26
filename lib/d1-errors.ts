// Telling D1 errors apart. No imports: the daily job and the account deletion use it too.

/**
 * A D1 error from a table that isn't there yet (its migration not applied): only then may a read be taken as "nothing
 * there". Any other error must fail closed.
 */
export const missingTable = (err: unknown): boolean => /no such table/i.test(err instanceof Error ? err.message : String(err));
