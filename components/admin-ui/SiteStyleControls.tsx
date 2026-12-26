'use client';
import Choices from '@/components/admin-ui/Choices';
import Tasks from '@/components/admin-ui/Tasks';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import { useSite } from '@/components/SiteProvider';
import { productGroup } from '@/lib/shop-words';

import { useState } from 'react';
import {
  accentColors,
  BUTTON_STYLES,
  CUSTOM_PALETTE,
  derivePalette,
  MAX_RADIUS,
  PAIRINGS,
  PALETTES,
  paletteOf,
  schemesOf,
  SHAPES,
  suggestAccent,
  themePalettes,
  type ColorSet,
  type Palette,
  type SiteTheme,
} from '@/lib/site-theme';
import styles from './SiteStyleControls.module.css';
import OwnFonts from './OwnFonts';

export function paletteDescription(colors: Palette) {
  if (colors.id === 'ivory') return 'Light and warm';
  if (colors.id === 'slate') return 'Dark and bold';
  if (colors.id === 'bronze') return 'Dark and warm';
  if (colors.manualDark) return 'Light, dark by the switch only';
  return colors.dark ? 'Follows the device' : colors.scheme === 'dark' ? 'Dark' : 'Light';
}

/** The same colour and type sample appears in both editors. */
export function StyleSample({ theme, heading = 'Welcome' }: { theme: SiteTheme; heading?: string }) {
  const [colors] = themePalettes(theme);
  const pairing = PAIRINGS.find(pair => pair.id === theme.fonts);
  const accent = accentColors(colors, theme.accent) ?? colors;
  const offset = theme.buttonStyle === 'offset';
  const radius = theme.radius ?? SHAPES.find(shape => shape.id === theme.buttons)?.btn;
  return <span aria-hidden className={styles.sample} style={{ background: colors.bg, color: colors.strong, fontFamily: pairing?.display }}>
    {heading}
    <b style={{ background: offset ? colors.strong : accent.accent, color: offset ? colors.bg : accent.btnText,
      boxShadow: offset ? '2px 2px ' + accent.accent : undefined, borderRadius: radius, fontFamily: pairing?.ui }}>Explore</b>
  </span>;
}

const PALETTE_GROUPS = [
  { label: 'Dark backgrounds', choices: PALETTES.filter(p => !p.dark && p.scheme === 'dark') },
  { label: 'Light backgrounds', choices: PALETTES.filter(p => !p.dark && p.scheme === 'light') },
  { label: 'Device and custom colors', choices: PALETTES.filter(p => p.dark), own: true },
];

const HEX = /^#[0-9a-fA-F]{6}$/;

/**
 * The site style choices: colours (with an own accent, checked for contrast), fonts and button
 * shape. Shown in the page editor's Style panel; `onChange` gets only looks that pass the checks
 * (an accent too hard to read is left out until it is fixed).
 */
export default function SiteStyleControls({ value, onChange }: { value: SiteTheme; onChange: (t: SiteTheme) => void }) {
  const site = useSite();
  const [moreColours, setMoreColours] = useState(false);
  const [colourSearch, setColourSearch] = useState('');
  const [ownAccent, setOwnAccent] = useState(!!value.accent);
  const [accentInput, setAccentInput] = useState(value.accent ?? paletteOf(value.palette).accent);
  // Undo (or a template) can bring another accent in from outside: follow it.
  const [seenAccent, setSeenAccent] = useState(value.accent);
  if (seenAccent !== value.accent) {
    setSeenAccent(value.accent);
    if (value.accent) {
      setOwnAccent(true);
      setAccentInput(value.accent);
    }
  }

  const [firstPalette] = useState(value.palette);
  const featured = [...new Set([value.palette, firstPalette, 'ivory', 'slate', PALETTES[0].id])].slice(0, 3);
  const query = colourSearch.trim().toLowerCase();
  const visiblePalette = (id: string, description: string) =>
    moreColours ? description.toLowerCase().includes(query) : featured.includes(id);
  const custom = value.palette === CUSTOM_PALETTE;
  const palette = paletteOf(custom ? PALETTES[0].id : value.palette);
  const passes = (p: typeof palette, a: string) => HEX.test(a) && schemesOf(p).every((s) => !!accentColors(s, a));
  const accentOk = !ownAccent || passes(palette, accentInput);
  const suggestion = ownAccent && !accentOk && !palette.dark && HEX.test(accentInput) ? suggestAccent(palette, accentInput) : null;

  /** Sends the look with the accent only when it is on and readable (a custom palette carries its own). */
  function emit(next: Omit<SiteTheme, 'accent'>, own = ownAccent, input = accentInput) {
    if (next.palette === CUSTOM_PALETTE) return onChange({ ...next, accent: null });
    const { colors: _colors, ...named } = next;
    void _colors;
    const p = paletteOf(named.palette);
    // The switch only makes sense for colours with a night mode.
    onChange({ ...named, toggle: p.dark ? named.toggle : undefined, accent: own && passes(p, input) ? input.toUpperCase() : null });
  }
  const { accent: _accent, ...base } = value;
  void _accent;
  const hasNight = themePalettes(value).length > 1;

  return (
    <div className={styles.controls}>
      <Tasks label="Style settings" names={['Colors', 'Fonts', 'Buttons']}>
        <fieldset className={styles.group} aria-label="Colors for all pages" data-featured={!moreColours || undefined}>
          <p className={styles.help}>Colors only. Your fonts and buttons stay the same.</p>
          <p className={styles.selected}>Selected · <strong>{custom ? 'Your own colors' : palette.name}</strong></p>
          {moreColours && (
            <label className={ui.field}>
              <span className={ui.label}>Find colors</span>
              <input type="search" className={ui.input} value={colourSearch} onChange={e => setColourSearch(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} />
            </label>
          )}
          {PALETTE_GROUPS.map(({ label, choices, own }) => {
            const showCustom = Boolean(own && visiblePalette(CUSTOM_PALETTE, 'Your own custom colors'));
            const shown = showCustom || choices.some(p => visiblePalette(p.id, p.name + ' ' + paletteDescription(p)));
            return (
              <div key={label} role="group" aria-label={label} hidden={!shown}>
                <p className={styles.paletteGroup}>{label}</p>
                <div className={styles.palettes}>
                  {choices.map(p => (
                    <label key={p.id} className={styles.palette} hidden={!visiblePalette(p.id, p.name + ' ' + paletteDescription(p))}>
                      <input
                        type="radio"
                        name="palette"
                        value={p.id}
                        checked={value.palette === p.id}
                        onChange={() => {
                          const input = ownAccent ? accentInput : p.accent;
                          if (!ownAccent) setAccentInput(p.accent);
                          emit({ ...base, palette: p.id }, ownAccent, input);
                        }}
                      />
                      <span className={styles.swatch} style={{ borderColor: p.borderStrong }}>
                        <StyleSample theme={{ ...value, palette: p.id, accent: ownAccent && passes(p, accentInput) ? accentInput : null }} />
                        {p.dark && <span className={styles.night} style={{ background: paletteOf(p.dark).bg }} />}
                      </span>
                      <span className={styles.paletteName}>
                        {p.name}
                        <small>{paletteDescription(p)}</small>
                      </span>
                    </label>
                  ))}
                  {own && (
                    <label className={styles.palette} hidden={!showCustom}>
                      <input
                        type="radio"
                        name="palette"
                        value={CUSTOM_PALETTE}
                        checked={custom}
                        onChange={() => emit({ ...base, palette: CUSTOM_PALETTE, colors: value.colors ?? startColors(palette) })}
                      />
                      <span
                        className={styles.swatch}
                        style={{ background: 'conic-gradient(from 90deg, #F4F4F1, #4E2A84, #1C1F24, #E8B931, #F4F4F1)', borderColor: 'var(--border-strong)' }}
                      />
                      <span className={styles.paletteName}>
                        Your own colors
                        <small>Exact codes</small>
                      </span>
                    </label>
                  )}
                </div>
              </div>
            );
          })}
          {query && !PALETTES.some(p => visiblePalette(p.id, p.name + ' ' + paletteDescription(p))) &&
            !visiblePalette(CUSTOM_PALETTE, 'Your own custom colors') && <p role="status">No matches. Try a shorter name.</p>}
          {!moreColours && <button type="button" className={ui.secondary} onClick={() => setMoreColours(true)}>More colors</button>}

          {custom && <OwnColours value={value.colors ?? startColors(palette)} onChange={(colors) => emit({ ...base, palette: CUSTOM_PALETTE, colors })} />}

          {hasNight && (
            <label className={styles.check}>
              <input type="checkbox" checked={!!value.toggle} onChange={(e) => emit({ ...base, toggle: e.target.checked || undefined })} />
              <span>Let visitors switch between light and dark</span>
              <small aria-hidden="true">{value.toggle ? 'On' : 'Off'}</small>
            </label>
          )}

          {!custom && (moreColours || ownAccent) && (
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={ownAccent}
                onChange={(e) => {
                  setOwnAccent(e.target.checked);
                  emit(base, e.target.checked);
                }}
              />
              <span>Use my own accent color</span>
              <small aria-hidden="true">{ownAccent ? 'On' : 'Off'}</small>
            </label>
          )}
          {!custom && ownAccent && (
            <div className={styles.accent}>
              <input
                type="color"
                value={HEX.test(accentInput) ? accentInput : '#000000'}
                onChange={(e) => {
                  const v = e.target.value.toUpperCase();
                  setAccentInput(v);
                  emit(base, true, v);
                }}
                aria-label="Pick the accent color"
              />
              <input
                className={styles.hex}
                value={accentInput}
                maxLength={7}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => {
                  const v = e.target.value.trim();
                  setAccentInput(v);
                  emit(base, true, v);
                }}
                aria-label="Accent color code"
              />
              <p className={styles.note} data-tone={accentOk ? 'ok' : 'error'} role="status">
                {accentOk ? (
                  <>Buttons and links stay easy to read on {palette.name}.</>
                ) : suggestion ? (
                  <>
                    Too hard to read on {palette.name}.{' '}
                    <button
                      type="button"
                      className={styles.link}
                      onClick={() => {
                        setAccentInput(suggestion);
                        emit(base, true, suggestion);
                      }}
                    >
                      Use {suggestion}
                    </button>{' '}
                    <span className={styles.chip} style={{ background: suggestion }} aria-hidden="true" />, the nearest color that is.
                  </>
                ) : (
                  <>Type a color like #A9744A.</>
                )}
              </p>
            </div>
          )}
          {!site.noShop && <p className={styles.help}>Each {productGroup(site).noun} can keep its own color.</p>}
        </fieldset>

        <fieldset className={styles.group}>
          <legend className={styles.legend}>Fonts</legend>
          <Choices as="div" noun="fonts" className={styles.fonts} initialIndex={PAIRINGS.findIndex((f) => f.id === value.fonts)}>
            {PAIRINGS.map((f) => (
              <label key={f.id} className={styles.font}>
                <input type="radio" name="fonts" value={f.id} checked={value.fonts === f.id} onChange={() => emit({ ...base, fonts: f.id })} />
                <span className={styles.fontCard}>
                  <span className={styles.fontDisplay} style={{ fontFamily: f.display }}>
                    Your site
                  </span>
                  <span className={styles.fontUi} style={{ fontFamily: f.ui }}>
                    {f.name}
                  </span>
                </span>
              </label>
            ))}
          </Choices>
          <OwnFonts value={value.fontFiles} onChange={(fontFiles) => emit({ ...base, fontFiles })} />
        </fieldset>

        <fieldset className={styles.group}>
          <legend className={styles.legend}>Buttons and corners</legend>
          <Choices as="div" noun="shapes" className={styles.shapes} initialIndex={SHAPES.findIndex((f) => f.id === value.buttons)}>
            {SHAPES.map((s) => (
              <label key={s.id} className={styles.shape}>
                <input type="radio" name="buttons" value={s.id} checked={value.buttons === s.id} onChange={() => emit({ ...base, buttons: s.id })} />
                <span className={styles.shapeCard}>
                  <span className={styles.shapeBtn} style={{ borderRadius: s.btn }}>
                    Order
                  </span>
                  {s.name}
                </span>
              </label>
            ))}
          </Choices>
          <p className={styles.help}>Photos, the menu card and form boxes get matching corners.</p>
          <label className={styles.check}>
            <input type="checkbox" checked={value.radius !== undefined} onChange={(e) => emit({ ...base, radius: e.target.checked ? 3 : undefined })} />
            <span>Exact corner size</span>
          </label>
          {value.radius !== undefined && (
            <div className={styles.radius}>
              <input
                type="range"
                min={0}
                max={MAX_RADIUS}
                value={value.radius}
                onChange={(e) => emit({ ...base, radius: Number(e.target.value) })}
                aria-label="Corner size in pixels"
              />
              <output className={styles.radiusValue}>{value.radius}px</output>
            </div>
          )}
          <Choices className={styles.shapes} noun="button styles" initialIndex={BUTTON_STYLES.findIndex((b) => b.id === value.buttonStyle)}>
            {BUTTON_STYLES.map((b) => (
              <label key={b.id} className={styles.shape}>
                <input
                  type="radio"
                  name="buttonStyle"
                  value={b.id}
                  checked={(value.buttonStyle ?? 'solid') === b.id}
                  onChange={() => emit({ ...base, buttonStyle: b.id === 'solid' ? undefined : b.id })}
                />
                <span className={styles.shapeCard}>
                  <span className={styles.shapeBtn} data-style={b.id}>
                    Order
                  </span>
                  {b.name}
                </span>
              </label>
            ))}
          </Choices>
        </fieldset>
      </Tasks>
    </div>
  );
}

/** Where "Your own colours" starts: the palette picked before it, as exact codes. */
function startColors(p: ReturnType<typeof paletteOf>): NonNullable<SiteTheme['colors']> {
  const set = (x: ReturnType<typeof paletteOf>): ColorSet => ({ bg: x.bg, text: x.text, accent: x.accent });
  return p.dark ? { light: set(p), dark: set(paletteOf(p.dark)) } : { light: set(p) };
}

const FIELDS: { key: keyof ColorSet; label: string; optional?: boolean }[] = [
  { key: 'bg', label: 'Page' },
  { key: 'text', label: 'Text' },
  { key: 'accent', label: 'Accent' },
  { key: 'surface', label: 'Cards', optional: true },
];

/**
 * The exact colour codes, by day and (optionally) by night. Each set is checked as it is typed (derivePalette);
 * only colours that read pass upward, so a half-typed code never reaches the preview.
 */
function OwnColours({ value, onChange }: { value: NonNullable<SiteTheme['colors']>; onChange: (c: NonNullable<SiteTheme['colors']>) => void }) {
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value && JSON.stringify(seen) !== JSON.stringify(value)) {
    setSeen(value);
    setDraft(value);
  }
  const problem = (set: ColorSet | undefined, night = false) => {
    if (!set) return null;
    const clean = Object.fromEntries(Object.entries(set).filter(([, v]) => v)) as unknown as ColorSet;
    const d = derivePalette(clean, 'custom', 'Your own colors');
    return typeof d === 'string' ? `${night ? 'Night: ' : ''}${d}` : null;
  };
  const update = (next: NonNullable<SiteTheme['colors']>) => {
    setDraft(next);
    if (!problem(next.light) && !problem(next.dark, true)) onChange(next);
  };
  const row = (mode: 'light' | 'dark') => {
    const set = draft[mode]!;
    return (
      <div className={styles.ownSet}>
        {FIELDS.map((f) => {
          const v = set[f.key] ?? '';
          const put = (x: string) => update({ ...draft, [mode]: { ...set, [f.key]: x || undefined } });
          return (
            <div key={f.key} className={styles.ownField}>
              <span className={styles.ownLabel} aria-hidden="true">
                {f.label}
                {f.optional && <small> optional</small>}
              </span>
              <input
                type="color"
                value={HEX.test(v) ? v : '#000000'}
                onChange={(e) => put(e.target.value.toUpperCase())}
                aria-label={`${mode === 'dark' ? 'Night ' : ''}${f.label} color`}
              />
              <input
                className={styles.hex}
                value={v}
                placeholder={f.optional ? 'Worked out' : '#RRGGBB'}
                maxLength={7}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => put(e.target.value.trim())}
                aria-label={`${mode === 'dark' ? 'Night ' : ''}${f.label} color code${f.optional ? ' (optional)' : ''}`}
              />
            </div>
          );
        })}
      </div>
    );
  };
  const err = problem(draft.light) ?? problem(draft.dark, true);
  return (
    <div className={styles.own}>
      <p className={styles.ownHead}>By day</p>
      {row('light')}
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={!!draft.dark}
          onChange={(e) => update(e.target.checked ? { ...draft, dark: { bg: '#1B1E23', text: '#E8EAEE', accent: '#B48EF0' } } : { light: draft.light })}
        />
        <span>Night colors too (follows the visitor&rsquo;s device)</span>
      </label>
      {draft.dark && (
        <>
          <p className={styles.ownHead}>By night</p>
          {row('dark')}
        </>
      )}
      <p className={styles.note} data-tone={err ? 'error' : 'ok'} role="status">
        {err ?? 'Text, buttons and links stay easy to read with these. The other shades are worked out from them.'}
      </p>
    </div>
  );
}
