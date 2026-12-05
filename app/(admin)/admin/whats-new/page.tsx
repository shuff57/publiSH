import Link from 'next/link';
import { WHATS_NEW } from '@/lib/whats-new';
import { MarkWhatsNewSeen } from '@/components/WhatsNewDot';
import ui from '../admin-ui.module.css';
import styles from './whats-new.module.css';

export const metadata = { title: 'What’s new' };

const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** Admin → What's new: each new feature with a short narrated video of the real admin. */
export default function WhatsNewPage() {
  return (
    <div className={styles.page}>
      <MarkWhatsNewSeen />
      <div>
        <h1 className={ui.title}>What&rsquo;s new</h1>
        <p className={ui.sub}>New things you can do in the admin, each with a short video. Turn the sound on, or read the captions.</p>
      </div>
      <ol className={styles.list}>
        {WHATS_NEW.map((e) => (
          <li key={e.id} className={styles.entry} aria-labelledby={`wn-${e.id}`}>
            <div className={styles.text}>
              <p className={styles.date}>{day(e.date)}</p>
              <h2 id={`wn-${e.id}`} className={styles.title}>{e.title}</h2>
              <p className={styles.summary}>{e.summary}</p>
              {e.steps.length > 0 && (
                <ol className={styles.steps}>
                  {e.steps.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              )}
              {e.action && (
                <Link href={e.action.href} className={ui.secondary}>
                  {e.action.label}
                </Link>
              )}
            </div>
            <video className={styles.video} controls preload="none" playsInline poster={e.media.poster} aria-label={e.media.alt}>
              <source src={e.media.video} type="video/mp4" />
              <track kind="captions" src={e.media.captions} srcLang="en" label="English" default />
            </video>
          </li>
        ))}
      </ol>
    </div>
  );
}
