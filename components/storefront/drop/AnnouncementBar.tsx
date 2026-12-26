// A drop shop's scrolling notice above the header, edited in Admin → Settings (lib/announcement.ts).
import type { CSSProperties } from 'react';
import { getD1 } from '@/lib/db';
import { getAnnouncement } from '@/lib/announcement';
import { getFontStack, DEFAULT_BANNER_FONT, DEFAULT_BANNER_WEIGHT } from '@/lib/fonts';
import Ticker from './Ticker';
import styles from './AnnouncementBar.module.css';

export default async function AnnouncementBar() {
  // No database (e.g. a bare `next start`): no bar, rather than no page.
  const banner = await Promise.resolve()
    .then(() => getAnnouncement(getD1()))
    .catch(() => null);
  if (!banner?.visible || !banner.text.trim()) return null;

  const text = banner.text;
  const barStyle = {
    '--banner-bg': banner.bgColor,
    '--banner-text': banner.textColor,
    '--banner-font': getFontStack(banner.fontFamily ?? DEFAULT_BANNER_FONT),
    '--banner-weight': String(banner.fontWeight ?? DEFAULT_BANNER_WEIGHT),
  } as CSSProperties;

  return (
    <div className={styles.bar} style={barStyle} role="region" aria-label="Store announcement">
      <span className="sr-only">{text}</span>
      <Ticker text={text} />
    </div>
  );
}
