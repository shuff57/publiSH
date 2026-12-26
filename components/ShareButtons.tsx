'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import { Butterfly, EnvelopeSimple, FacebookLogo, PinterestLogo, ShareNetwork, XLogo } from '@phosphor-icons/react';
import type { Icon } from '@phosphor-icons/react';
import { shareableUrl, shareLinks, type ShareNetwork as Network, type ShareTarget } from '@/lib/share-buttons';
import styles from './ShareButtons.module.css';

const noSubscribe = () => () => {};
/** The browser's own Share sheet (most phones). False on the server, so the first paint matches. */
const hasShareSheet = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function';

const ICONS: Record<Network, Icon> = { facebook: FacebookLogo, pinterest: PinterestLogo, x: XLogo, bluesky: Butterfly, email: EnvelopeSimple };

/**
 * A row of share links for one page (lib/share-buttons.ts). Each is a plain link: nothing from any network loads
 * until the visitor presses one. Where the browser has a Share sheet (most phones), a Share button opens it; it
 * appears only after the page has loaded, so the server's page and the browser's match.
 * `label`: the words before the buttons (none when empty); `name`: the row's name for screen readers.
 * `preview`: the page editor, where the links don't go anywhere.
 */
export default function ShareButtons({ target, label, name = 'Share', preview = false }: { target: ShareTarget; label?: ReactNode; name?: string; preview?: boolean }) {
  const links = shareLinks(target);
  const url = shareableUrl(target.url);
  const canShare = useSyncExternalStore(noSubscribe, hasShareSheet, () => false);
  if (!links.length || !url) return null;

  async function nativeShare() {
    if (preview) return;
    try {
      await navigator.share({ title: target.title, url: url ?? undefined });
    } catch {
      // Closed without sharing (AbortError), or the browser refused: nothing to do.
    }
  }

  return (
    <div className={styles.row} role="group" aria-label={name || 'Share'} data-part="share">
      {label && <span className={styles.label}>{label}</span>}
      <ul className={styles.list}>
        {canShare && (
          <li>
            <button type="button" className={styles.button} onClick={nativeShare}>
              <ShareNetwork size={18} aria-hidden="true" />
              <span>Share</span>
            </button>
          </li>
        )}
        {links.map((l) => {
          const I = ICONS[l.network];
          const email = l.network === 'email';
          return (
            <li key={l.network}>
              <a
                href={l.href}
                className={styles.button}
                {...(email ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
                aria-label={email ? 'Share by email' : `Share on ${l.label} (opens in a new tab)`}
                onClick={preview ? (e) => e.preventDefault() : undefined}
              >
                <I size={18} aria-hidden="true" />
                <span className={styles.name}>{l.label}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
