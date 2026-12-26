import type { Metadata } from 'next';
import { HOSTED_SITES_PATH, SHOWCASE_THEME } from '@/lib/showcase';
import { themeCss } from '@/lib/site-theme';
import PublishChrome from './PublishChrome';
import { HostedSiteCards } from './RunningOn';
import styles from './PublishParts.module.css';

const TITLE = 'Hosted sites';
const DESCRIPTION = 'Explore websites and shops hosted by publiSH.';
const CANONICAL = `https://publish.lefthanddev.com${HOSTED_SITES_PATH}`;

export const hostedSitesMetadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: CANONICAL },
  openGraph: { title: `${TITLE} | publiSH`, description: DESCRIPTION, url: CANONICAL, siteName: 'publiSH', type: 'website' },
};

export default function HostedSites({ makers }: { makers: boolean }) {
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: themeCss(SHOWCASE_THEME) }} />
      <PublishChrome current={HOSTED_SITES_PATH} makers={makers}>
        <div className={styles.hostedWrap}>
          <header className={styles.hostedHead}>
            <h1>{TITLE}</h1>
            <p>{DESCRIPTION}</p>
          </header>
          <HostedSiteCards />
        </div>
      </PublishChrome>
    </>
  );
}
