// The one plain line under each photo in "Photos on this site". The server lists every place a photo is found
// in words for its own checks (lib/photo-library.ts placeOf: "Page: Home", "Page history: Home", "Get started
// answers"); a person only needs to know where it shows, or that it is free to delete.

const SHOWN = 3;

/** "Page: Home" → "Home". Older copies of a page are not a place it shows, so they are handled apart. */
function plainPlace(place: string): string {
  if (place === 'Get started answers') return 'your Get started answers';
  if (place === 'Past orders') return 'past orders';
  const i = place.indexOf(': ');
  return i > 0 ? place.slice(i + 2) : place;
}

export function usedLine(usedIn: string[], inField: boolean): string {
  if (inField) return 'In this field';
  const live = [...new Set(usedIn.filter((p) => !p.startsWith('Page history:')).map(plainPlace))];
  if (live.length) {
    const more = live.length - SHOWN;
    return `Used on ${live.slice(0, SHOWN).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
  }
  const history = [...new Set(usedIn.filter((p) => p.startsWith('Page history:')).map(plainPlace))];
  if (history.length) return `Only in older versions of ${history.slice(0, SHOWN).join(', ')}`;
  return 'Not used yet';
}
