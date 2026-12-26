// The words at the top of Check site: problems are counted (not pages), and the pages that were looked at are named.

/** "2 things to fix", "1 thing to fix", or the good news. */
export function fixCountLine(fixes: number): string {
  if (fixes <= 0) return 'Nothing to fix';
  return `${fixes} ${fixes === 1 ? 'thing' : 'things'} to fix`;
}

/** "3 more to look over" for the softer findings; empty when there are none. */
export function reviewCountLine(reviews: number): string {
  return reviews > 0 ? `${reviews} more to look over` : '';
}

/** "Pages checked: Home, About and Contact." */
export function checkedPagesLine(names: string[]): string {
  if (!names.length) return '';
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `Pages checked: ${list}.`;
}

/** "Checked just now", "Checked 4 minutes ago", "Checked an hour ago": when this check finished, as the owner reads it. */
export function checkedAgoLine(at: number, now: number): string {
  const mins = Math.floor(Math.max(0, now - at) / 60_000);
  if (mins < 1) return 'Checked just now';
  if (mins < 60) return `Checked ${mins === 1 ? 'a minute' : `${mins} minutes`} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `Checked ${hours === 1 ? 'an hour' : `${hours} hours`} ago`;
  const days = Math.floor(hours / 24);
  return `Checked ${days === 1 ? 'a day' : `${days} days`} ago`;
}
