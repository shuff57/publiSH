'use client';

// The page editor's logo panel. The logo waits in the page's draft (PageDoc.logo) and goes on every page with Publish, like
// the colors. The full menus form (MenusForm.tsx) has its own Save and changes the site at once.
import { useEffect, useRef } from 'react';
import { CheckCircle } from '@phosphor-icons/react';
import { logoKey } from '@/lib/builder/logo';
import type { PageLogo } from '@/lib/builder/types';
import PhotoPicker from './PhotoPicker';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './MenusForm.module.css';

const LOGO_SIZES = [{ name: 'Small', height: 36 }, { name: 'Medium', height: 52 }, { name: 'Big', height: 72 }] as const;
const nearestSize = (height: number) => LOGO_SIZES.reduce((a, b) => (Math.abs(b.height - height) < Math.abs(a.height - height) ? b : a));
/** Whether a picture is much wider than it is tall. One that can't be read, or takes long, counts as a mark. */
const isWide = (src: string) => new Promise<boolean>((resolve) => {
  const img = new Image();
  setTimeout(() => resolve(false), 2000);
  img.onload = () => resolve(img.naturalWidth > img.naturalHeight * 2);
  img.onerror = () => resolve(false);
  img.src = src;
});

/** The same logo, drawn the same way. */
export const sameLogo = (a: PageLogo | null, b: PageLogo | null) =>
  logoKey(a) === logoKey(b);

/** `draft`: the logo the open page carries; undefined when it changes nothing. `live`: the one visitors see. */
export default function LogoPanel({ draft, live, onChange }: { draft: PageLogo | null | undefined; live: PageLogo | null; onChange: (logo: PageLogo | null) => void }) {
  const logo = draft === undefined ? live : draft;
  const waiting = draft !== undefined;
  // Another picture chosen while the first was still being measured has the word from then on.
  const turn = useRef(0);
  const height = useRef(LOGO_SIZES[1].height as number);
  useEffect(() => { if (logo) height.current = logo.height; }, [logo]);
  const pick = (urls: string[]) => {
    const mine = ++turn.current, src = urls[0];
    if (!src) return onChange(null);
    // A wide logo usually has the name in it. A round or square one is a mark: the name stays beside it.
    void isWide(src).then((wide) => { if (mine === turn.current) onChange({ src, height: height.current, ...(wide ? {} : { name: true }) }); });
  };
  return (
    <div className={styles.logo} data-logo-added={logo && waiting ? '' : undefined}>
      <h2 className={styles.logoTitle}>Your logo</h2>
      {!logo && !waiting && <p>Your logo goes at the top of every page.</p>}
      <p className={`${ui.saveStatus} ${styles.logoSaid}`} data-tone={waiting ? 'ok' : undefined} role="status" aria-live="polite">{waiting && <>
        <CheckCircle size={20} weight="fill" aria-hidden="true" />{logo ? 'Done! Every page gets it when you publish.' : 'Your business name shows instead. Every page gets it when you publish.'}
      </>}</p>
      <PhotoPicker value={logo ? [logo.src] : []} onChange={pick} folder="header-logo" single noun="logo">
        {logo && <>
          <fieldset className={styles.logoSize}>
            <legend className={ui.label}>Size</legend>
            {LOGO_SIZES.map((size) => (
              <button key={size.name} type="button" className={ui.secondary} aria-pressed={size === nearestSize(logo.height)}
                onClick={() => onChange({ ...logo, height: size.height })}>{size.name}</button>
            ))}
          </fieldset>
          <label className={styles.logoName}>
            <input type="checkbox" checked={!!logo.name}
              onChange={(e) => { const { name: _off, ...rest } = logo; void _off; onChange(e.target.checked ? { ...rest, name: true } : rest); }} />
            <span style={{ textWrap: 'balance' }}>Show my business name next to it</span>
          </label>
        </>}
      </PhotoPicker>
      {/* With no logo on the site yet, taking the new one away does the same. */}
      {waiting && live && <button type="button" className={ui.secondary} onClick={() => { turn.current++; onChange(live); }}>Go back to the logo on my site</button>}
    </div>
  );
}
