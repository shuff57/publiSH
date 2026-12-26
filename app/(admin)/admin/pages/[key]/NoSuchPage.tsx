import Link from 'next/link';
import ui from '../../admin-ui.module.css';

/** A page address that is not on the site, shown inside the admin (not the public site's 404). */
export function readableKey(key: string): string {
  try {
    return decodeURIComponent(key);
  } catch {
    return key;
  }
}

export default function NoSuchPage({ pageKey }: { pageKey: string }) {
  return (
    <div className={ui.form}>
      <div>
        <h1 className={ui.title}>Page not found</h1>
        <p className={ui.sub}>There is no page called “{readableKey(pageKey)}”.</p>
      </div>
      <p className={ui.help}>It may have been renamed or removed, or the address was typed a little differently.</p>
      <div className={ui.fieldActions}>
        <Link href="/admin/pages" className={ui.primary}>Back to Pages</Link>
      </div>
    </div>
  );
}
