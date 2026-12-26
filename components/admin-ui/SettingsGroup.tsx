import type { ReactNode } from 'react';
import styles from './Settings.module.css';

/** The Settings page groups, in page order. The jump list and the group headings both read this. */
export const SETTINGS_GROUPS = [
  { id: 'settings-selling', title: 'Selling' },
  { id: 'settings-delivery', title: 'Delivery' },
  { id: 'settings-email', title: 'Email' },
  { id: 'settings-page', title: 'Your shop page' },
  { id: 'settings-account', title: 'Account and admins' },
  { id: 'settings-taxes', title: 'Taxes' },
  { id: 'settings-more', title: 'More tools' },
] as const;

export type SettingsGroupId = (typeof SETTINGS_GROUPS)[number]['id'];

/** A labelled group of Settings cards. The id is the jump-list anchor. */
export default function SettingsGroup({ id, children }: { id: SettingsGroupId; children: ReactNode }) {
  const group = SETTINGS_GROUPS.find((g) => g.id === id)!;
  return (
    <section id={id} className={styles.group} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className={styles.groupTitle}>{group.title}</h2>
      {children}
    </section>
  );
}

/** Short list of anchor links to the groups, at the top of the page. */
export function SettingsJump() {
  return (
    <nav className={styles.jump} aria-label="Settings sections">
      <ul className={styles.jumpList}>
        {SETTINGS_GROUPS.map((g) => (
          <li key={g.id}><a className={styles.jumpLink} href={`#${g.id}`}>{g.title}</a></li>
        ))}
      </ul>
    </nav>
  );
}
