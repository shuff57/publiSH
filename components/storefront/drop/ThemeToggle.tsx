'use client';

import { useSyncExternalStore } from 'react';
import { currentMode, flipMode, subscribeMode, switchLabel } from '@/lib/theme-mode';
import styles from './ThemeToggle.module.css';

interface ThemeToggleProps {
  /** Show "Light / Dark" label beside icon */
  labeled?: boolean;
}

const SunIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="5" />
    <line x1="12" y1="1" x2="12" y2="3" />
    <line x1="12" y1="21" x2="12" y2="23" />
    <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
    <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
    <line x1="1" y1="12" x2="3" y2="12" />
    <line x1="21" y1="12" x2="23" y2="12" />
    <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
    <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
  </svg>
);

const MoonIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
  </svg>
);

const shownDark = () => currentMode() === 'dark';

export default function ThemeToggle({ labeled = false }: ThemeToggleProps) {
  const isDark = useSyncExternalStore(subscribeMode, shownDark, () => false);

  return (
    <button
      type="button"
      onClick={() => flipMode()}
      aria-label={switchLabel(isDark ? 'dark' : 'light')}
      title={isDark ? 'Light mode' : 'Dark mode'}
      className={styles.toggle}
      data-labeled={labeled}
    >
      {isDark ? <SunIcon /> : <MoonIcon />}
      {labeled && <span className={styles.label}>{isDark ? 'Light' : 'Dark'}</span>}
    </button>
  );
}
