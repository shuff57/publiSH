'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Desktop, DeviceMobile } from '@phosphor-icons/react';
import { accentColors, DEFAULT_THEME, PAIRINGS, PALETTES, paletteOf, schemesOf, SHAPES, suggestAccent, themeCss, type SiteTheme } from '@/lib/site-theme';
import styles from './SiteStyleForm.module.css';

const same = (a: SiteTheme, b: SiteTheme) => a.palette === b.palette && a.accent === b.accent && a.fonts === b.fonts && a.buttons === b.buttons;

/**
 * Admin → Pages → Site style: colours, fonts and button shape for the whole site, tried on a live
 * preview of the real home (or maker) page before saving. The admin itself never changes look.
 */
export default function SiteStyleForm({ saved: initial, isOriginal }: { saved: SiteTheme; isOriginal: boolean }) {
  const [saved, setSaved] = useState(initial);
  const [t, setT] = useState(initial);
  const [ownAccent, setOwnAccent] = useState(!!initial.accent);
  const [accentInput, setAccentInput] = useState(initial.accent ?? paletteOf(initial.palette).accent);
  const [page, setPage] = useState<'home' | 'maker'>('home');
  const [view, setView] = useState<'desktop' | 'phone'>('desktop');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error' | 'info'; text: string } | null>(isOriginal ? { tone: 'info', text: 'The original look' } : null);
  const frame = useRef<HTMLIFrameElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  const palette = paletteOf(t.palette);
  const accentOk = !ownAccent || (/^#[0-9a-fA-F]{6}$/.test(accentInput) && schemesOf(palette).every((p) => !!accentColors(p, accentInput)));
  const suggestion = ownAccent && !accentOk && !palette.dark && /^#[0-9a-fA-F]{6}$/.test(accentInput) ? suggestAccent(palette, accentInput) : null;
  // What the preview shows: an accent that fails the check is left out until it is fixed.
  const shown: SiteTheme = { ...t, accent: ownAccent && accentOk ? accentInput.toUpperCase() : null };
  const dirty = !same(shown, saved);

  const css = themeCss(shown);
  const send = useCallback(() => {
    frame.current?.contentWindow?.postMessage({ type: 'css', css }, window.location.origin);
  }, [css]);

  useEffect(() => {
    send();
  }, [send]);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin === window.location.origin && e.source === frame.current?.contentWindow && e.data?.type === 'look-ready') send();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [send]);

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const deviceW = view === 'phone' ? 390 : Math.max(1280, size.w);
  const scale = size.w && deviceW > size.w ? size.w / deviceW : 1;

  async function put(body: unknown, done: string) {
    setBusy(true);
    setMsg({ tone: 'info', text: 'Saving…' });
    const res = await fetch('/api/admin/site-theme', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: SiteTheme };
    setBusy(false);
    if (!res.ok || !json.success || !json.data) {
      setMsg({ tone: 'error', text: json.error || 'Could not save' });
      return null;
    }
    setSaved(json.data);
    setMsg({ tone: 'ok', text: done });
    return json.data;
  }

  async function reset() {
    if (!window.confirm('Go back to the original look (Bronze, Classic fonts, square buttons)?')) return;
    const d = await put({ reset: true }, 'Back to the original look. Visitors see it within a minute.');
    if (d) {
      setT(DEFAULT_THEME);
      setOwnAccent(false);
      setAccentInput(paletteOf('bronze').accent);
    }
  }

  return (
    <div className={styles.screen}>
      <header className={styles.bar}>
        <Link href="/admin/pages" className={styles.back}>
          <ArrowLeft size={14} aria-hidden="true" /> Pages
        </Link>
        <h1 className={styles.title}>Site style</h1>
        <div className={styles.switch} role="group" aria-label="Page shown">
          {(['home', 'maker'] as const).map((p) => (
            <button key={p} type="button" aria-pressed={page === p} onClick={() => setPage(p)}>{p === 'home' ? 'Home' : 'The maker'}</button>
          ))}
        </div>
        <div className={styles.switch} role="group" aria-label="Preview size">
          <button type="button" aria-pressed={view === 'desktop'} onClick={() => setView('desktop')} aria-label="Computer view"><Desktop size={17} /></button>
          <button type="button" aria-pressed={view === 'phone'} onClick={() => setView('phone')} aria-label="Phone view"><DeviceMobile size={17} /></button>
        </div>
        <span className={styles.status} data-tone={msg?.tone} role="status" aria-live="polite">{dirty ? 'Not saved yet' : msg?.text}</span>
        <button type="button" className={styles.ghost} onClick={reset} disabled={busy}>Original look</button>
        <button type="button" className={styles.primary} onClick={() => put({ theme: shown }, 'Saved. Visitors see it within a minute.')} disabled={busy || !dirty || !accentOk}>
          Save
        </button>
      </header>

      <div className={styles.panel}>
        <fieldset className={styles.group}>
          <legend className={styles.legend}>Colours</legend>
          <div className={styles.palettes}>
            {PALETTES.map((p) => (
              <label key={p.id} className={styles.palette}>
                <input
                  type="radio"
                  name="palette"
                  value={p.id}
                  checked={t.palette === p.id}
                  onChange={() => {
                    setT({ ...t, palette: p.id });
                    if (!ownAccent) setAccentInput(p.accent);
                  }}
                />
                {/* A palette that follows the device shows its day and night colours side by side. */}
                <span className={styles.swatch} style={{ background: p.dark ? `linear-gradient(135deg, ${p.bg} 50%, ${paletteOf(p.dark).bg} 50%)` : p.bg, color: p.text, borderColor: p.borderStrong }}>
                  <span className={styles.swatchAa} style={{ color: p.strong }}>Aa</span>
                  <span className={styles.swatchBtn} style={{ background: p.accent }} />
                  <span className={styles.swatchLine} style={{ background: p.muted }} />
                </span>
                <span className={styles.paletteName}>
                  {p.name}
                  <small>{p.dark ? 'Follows the device' : p.scheme === 'dark' ? 'Dark' : 'Light'}</small>
                </span>
              </label>
            ))}
          </div>

          <label className={styles.check}>
            <input type="checkbox" checked={ownAccent} onChange={(e) => setOwnAccent(e.target.checked)} />
            <span>Use my own accent colour</span>
          </label>
          {ownAccent && (
            <div className={styles.accent}>
              <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(accentInput) ? accentInput : '#000000'} onChange={(e) => setAccentInput(e.target.value.toUpperCase())} aria-label="Pick the accent colour" />
              <input className={styles.hex} value={accentInput} maxLength={7} spellCheck={false} onChange={(e) => setAccentInput(e.target.value.trim())} aria-label="Accent colour code" />
              <p className={styles.note} data-tone={accentOk ? 'ok' : 'error'} role="status">
                {accentOk ? (
                  <>Buttons and links stay easy to read on {palette.name}.</>
                ) : suggestion ? (
                  <>
                    Too hard to read on {palette.name}.{' '}
                    <button type="button" className={styles.link} onClick={() => setAccentInput(suggestion)}>
                      Use {suggestion}
                    </button>{' '}
                    <span className={styles.chip} style={{ background: suggestion }} aria-hidden="true" />, the nearest colour that is.
                  </>
                ) : (
                  <>Type a colour like #A9744A.</>
                )}
              </p>
            </div>
          )}
          <p className={styles.help}>Each menu still adds its own season colour, kept readable on any of these.</p>
        </fieldset>

        <fieldset className={styles.group}>
          <legend className={styles.legend}>Fonts</legend>
          <div className={styles.fonts}>
            {PAIRINGS.map((f) => (
              <label key={f.id} className={styles.font}>
                <input type="radio" name="fonts" value={f.id} checked={t.fonts === f.id} onChange={() => setT({ ...t, fonts: f.id })} />
                <span className={styles.fontCard}>
                  <span className={styles.fontDisplay} style={{ fontFamily: f.display }}>The Winter Menu</span>
                  <span className={styles.fontUi} style={{ fontFamily: f.ui }}>{f.name}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className={styles.group}>
          <legend className={styles.legend}>Buttons and corners</legend>
          <div className={styles.shapes}>
            {SHAPES.map((s) => (
              <label key={s.id} className={styles.shape}>
                <input type="radio" name="buttons" value={s.id} checked={t.buttons === s.id} onChange={() => setT({ ...t, buttons: s.id })} />
                <span className={styles.shapeCard}>
                  <span className={styles.shapeBtn} style={{ borderRadius: s.btn }}>Order</span>
                  {s.name}
                </span>
              </label>
            ))}
          </div>
          <p className={styles.help}>Photos, the menu card and form boxes get matching corners.</p>
        </fieldset>
      </div>

      <div className={styles.stage} ref={stage}>
        <div className={styles.device} data-view={view} style={{ width: deviceW, height: size.h ? size.h / scale - (view === 'phone' ? 48 / scale : 0) : '100%', transform: `scale(${scale})` }}>
          <iframe key={page} ref={frame} src={`/builder/${page}?look=1`} title="Preview of the site style" className={styles.frame} onLoad={send} />
        </div>
      </div>
    </div>
  );
}
