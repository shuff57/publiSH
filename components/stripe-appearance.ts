'use client';

import type { Appearance } from '@stripe/stripe-js';

/**
 * Stripe's fields styled to sit inside the page: colours and corners come from the site style
 * (lib/site-theme.ts, as CSS variables on <html>), read once in the browser. Before that (on the
 * server) the original dark look is used.
 */
export function appearanceFromPage(): Appearance {
  const css = typeof document === 'undefined' ? null : getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css?.getPropertyValue(name).trim() || fallback;
  const accent = v('--accent-hover', '#BD8A5F');
  const border = v('--border-strong', '#3A342E');
  const muted = v('--text-muted', '#A39C90');
  const radius = v('--radius-box', '0px');
  return {
    theme: v('color-scheme', 'dark') === 'light' ? 'stripe' : 'night',
    variables: {
      colorPrimary: accent,
      colorBackground: v('--bg', '#0D0C0B'),
      colorText: v('--text', '#ECE6DA'),
      colorTextSecondary: muted,
      colorTextPlaceholder: v('--text-subtle', '#8F887C'),
      colorDanger: v('--form-error-text', '#F08A7E'),
      colorIcon: muted,
      // System fonts on purpose: loading the site's fonts inside Stripe's fields would fetch them from
      // Google and send the buyer's IP there (the privacy page says fonts are self-hosted).
      fontFamily: '"Helvetica Neue", Arial, sans-serif',
      fontSizeBase: '15px',
      borderRadius: radius,
      spacingUnit: '4px',
    },
    rules: {
      '.Input': { border: `1px solid ${border}`, boxShadow: 'none', padding: '13px 14px' },
      '.Input:focus': { border: `1px solid ${accent}`, boxShadow: `0 0 0 1px ${accent}` },
      '.Label': { fontSize: '11px', fontWeight: '500', letterSpacing: '0.14em', textTransform: 'uppercase', color: muted },
      '.Tab': { border: `1px solid ${border}`, boxShadow: 'none' },
      '.Tab--selected': { border: `1px solid ${accent}`, boxShadow: `0 0 0 1px ${accent}` },
    },
  };
}
