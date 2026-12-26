// The free card's pages (app/makers/new, signin, card) in publiSH's look: its theme and chrome, the login card's frame.
import PublishChrome from './PublishChrome';
import { SHOWCASE_THEME } from '@/lib/showcase';
import { themeCss } from '@/lib/site-theme';
import styles from './CardPages.module.css';

/** `makers`: whether the top menu shows its Makers link (lib/makers-menu.ts makersLink). */
export function CardShell({ makers, children, wide = false }: { makers: boolean; children: React.ReactNode; wide?: boolean }) {
  return (
    <>
      {/* Built only from the fixed palette, font and shape lists (lib/site-theme.ts). */}
      <style dangerouslySetInnerHTML={{ __html: themeCss(SHOWCASE_THEME) }} />
      <PublishChrome current="/makers" makers={makers}>
        <div className={`${styles.shell} ${wide ? styles.wide : ''}`}>{children}</div>
      </PublishChrome>
    </>
  );
}

export { styles as cardStyles };
