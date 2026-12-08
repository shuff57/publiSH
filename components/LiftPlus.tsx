// A "+" between capitals or figures ("A+B", "A + B") lifted to the middle of the capitals. In the
// display fonts (Cormorant above all) the plus is drawn at lowercase height, so in a name like
// "A+B Studio" it sits low. Used for site names and headings; body text keeps the font's own plus.
import { Fragment } from 'react';

const BETWEEN_CAPS = /([A-Z0-9]\s?)\+(?=\s?[A-Z0-9])/g;

export function liftPlus(text: string): React.ReactNode {
  if (!text.includes('+')) return text;
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(BETWEEN_CAPS)) {
    const plusAt = m.index! + m[1].length;
    out.push(text.slice(last, plusAt), <span key={plusAt} className="lift-plus">+</span>);
    last = plusAt + 1;
  }
  if (!out.length) return text;
  out.push(text.slice(last));
  return <Fragment>{out}</Fragment>;
}
