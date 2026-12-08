'use client';

import { useState } from 'react';
import { accentColors, PAIRINGS, PALETTES, paletteOf, schemesOf, SHAPES, suggestAccent, type SiteTheme } from '@/lib/site-theme';
import styles from './SiteStyleControls.module.css';

const HEX = /^#[0-9a-fA-F]{6}$/;

/**
 * The site style choices: colours (with an own accent, checked for contrast), fonts and button
 * shape. Shown in the page editor's Style panel; `onChange` gets only looks that pass the checks
 * (an accent too hard to read is left out until it is fixed).
 */
export default function SiteStyleControls({ value, onChange }: { value: SiteTheme; onChange: (t: SiteTheme) => void }) {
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

  const palette = paletteOf(value.palette);
  const passes = (p: typeof palette, a: string) => HEX.test(a) && schemesOf(p).every((s) => !!accentColors(s, a));
  const accentOk = !ownAccent || passes(palette, accentInput);
  const suggestion = ownAccent && !accentOk && !palette.dark && HEX.test(accentInput) ? suggestAccent(palette, accentInput) : null;

  /** Sends the look with the accent only when it is on and readable. */
  function emit(next: Omit<SiteTheme, 'accent'>, own = ownAccent, input = accentInput) {
    const p = paletteOf(next.palette);
    onChange({ ...next, accent: own && passes(p, input) ? input.toUpperCase() : null });
  }
  const base = { palette: value.palette, fonts: value.fonts, buttons: value.buttons };

  return (
    <div className={styles.controls}>
      <fieldset className={styles.group}>
        <legend className={styles.legend}>Colours</legend>
        <div className={styles.palettes}>
          {PALETTES.map((p) => (
            <label key={p.id} className={styles.palette}>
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
          <input
            type="checkbox"
            checked={ownAccent}
            onChange={(e) => {
              setOwnAccent(e.target.checked);
              emit(base, e.target.checked);
            }}
          />
          <span>Use my own accent colour</span>
        </label>
        {ownAccent && (
          <div className={styles.accent}>
            <input
              type="color"
              value={HEX.test(accentInput) ? accentInput : '#000000'}
              onChange={(e) => {
                const v = e.target.value.toUpperCase();
                setAccentInput(v);
                emit(base, true, v);
              }}
              aria-label="Pick the accent colour"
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
              aria-label="Accent colour code"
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
              <input type="radio" name="fonts" value={f.id} checked={value.fonts === f.id} onChange={() => emit({ ...base, fonts: f.id })} />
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
              <input type="radio" name="buttons" value={s.id} checked={value.buttons === s.id} onChange={() => emit({ ...base, buttons: s.id })} />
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
  );
}
