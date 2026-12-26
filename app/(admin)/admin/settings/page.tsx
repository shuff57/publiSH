import Link from 'next/link';
import { CaretRight } from '@phosphor-icons/react/dist/ssr';
import { getD1 } from '@/lib/db';
import { getSettings } from '@/lib/catalog';
import SettingsForm from '@/components/admin-ui/SettingsForm';
import AdminPasswordGate from '@/components/admin-ui/AdminPasswordGate';
import AdminsCard, { type AdminsData } from '@/components/admin-ui/AdminsCard';
import { adminsOverview } from '@/lib/admin-invites';
import { auth } from '@/lib/auth/config';
import { paymentRequestMode } from '@/lib/payment-setup';
import GoLiveCard from '@/components/admin-ui/GoLiveCard';
import StripeSetupButton from '@/components/admin-ui/StripeSetupButton';
import { getShopStatus, goLiveProblems } from '@/lib/go-live';
import TaxCard from '@/components/admin-ui/TaxCard';
import ExportCard from '@/components/admin-ui/ExportCard';
import { getTaxSettings } from '@/lib/tax';
import SocialLinksCard from '@/components/admin-ui/SocialLinksCard';
import { getSocialLinks, resetSocialCache } from '@/lib/social-links';
import ShareButtonsCard from '@/components/admin-ui/ShareButtonsCard';
import { getShareSettings, resetShareCache } from '@/lib/share-buttons';
import AiCrawlersCard from '@/components/admin-ui/AiCrawlersCard';
import { getAiCrawlerSetting, resetAiCrawlerCache } from '@/lib/ai-crawler-setting';
import { hasOrderPolicies, hasShop } from '@/lib/legal';
import { shopWords } from '@/lib/shop-words';
import MarketCard from '@/components/admin-ui/MarketCard';
import { getMarketListing, marketConnection, NOT_LISTED } from '@/lib/market-listing';
import { configuredSite, site } from '@/lib/site';
import AnnouncementCard from '@/components/admin-ui/AnnouncementCard';
import { getAnnouncement } from '@/lib/announcement';
import { isDropStore } from '@/lib/storefront';
import ProductFeedsCard from '@/components/admin-ui/ProductFeedsCard';
import { feedable, feedPieces, feedsOpen } from '@/lib/product-feeds';
import { connectConfig, stripeConnectProblem, stripeConnectStatus } from '@/lib/stripe-connect';
import { connectSeller } from '@/lib/stripe-connect-store';
import { feeBandsText, feeDollars, monthShare, shopShareExempt } from '@/lib/shop-fee';
import { overlappingCheckoutExample, SHOP_SHARE_HOLDS, SHOP_SHARE_REFUNDS, SHOP_SHARE_SALES } from '@/lib/sales-share';
import { siteOrigin } from '@/lib/page-meta';
import SettingsGroup, { SettingsJump } from '@/components/admin-ui/SettingsGroup';
import RevealOnHash from '@/components/admin-ui/RevealOnHash';
import ClassesCard from '@/components/admin-ui/ClassesCard';
import SellingCard from '@/components/admin-ui/SellingCard';
import { sellingUnavailable } from '@/lib/site-features';
import { SELLING_TERMS_VERSION, sellingTerms } from '@/lib/selling-terms';
import { PAYMENTS_LIVE_LINE, PAYMENTS_MODE_LINE, paymentsButtonLabel, paymentsStatusLine } from '@/components/admin-ui/settings-payments';
import styles from '@/components/admin-ui/Settings.module.css';
import ui from '../admin-ui.module.css';

export const metadata = { title: 'Settings' };
export const dynamic = 'force-dynamic';

/** The Admins card's first list (lib/admin-invites.ts): the page is admin-only, like the card's API. */
async function adminsData(): Promise<AdminsData> {
  const db = getD1();
  const [{ admins, invites }, session] = await Promise.all([adminsOverview(db), auth()]);
  const you = Number(session?.user?.id ?? 0);
  return { admins, invites, you: Number.isInteger(you) ? you : 0 };
}

export default async function SettingsPage() {
  const announcement = isDropStore(site()) ? await getAnnouncement(getD1()) : null;
  resetSocialCache();
  const social = await getSocialLinks(getD1());
  resetShareCache();
  const share = await getShareSettings(getD1());
  resetAiCrawlerCache();
  const aiCrawlers = await getAiCrawlerSetting(getD1());
  const listing = await getMarketListing(getD1()).catch(() => NOT_LISTED);
  // Product feeds: only for a shop with its own checkout (orders by message have nothing to send to a network).
  const origin = siteOrigin();
  const stripe = await stripeConnectStatus();
  const connectProblem = stripeConnectProblem(stripe);
  const connectSellerRow = stripe ? await connectSeller(getD1()).catch(() => null) : null;
  const shareExempt = shopShareExempt();
  const feeShare = !shareExempt && connectSellerRow?.account_id ? await monthShare(getD1()).catch(() => null) : null;
  const connect = connectConfig();
  const canOnboard = Boolean(stripe && stripe !== 'ready' && stripe !== 'unavailable' && connect?.secretKey && connect.publishableKey &&
    stripe !== 'live_account' && (await auth())?.user?.email?.trim().toLowerCase() === connect.email);
  // A site set up with nothing for sale is open whether or not it can take cards.
  const liveProblems = configuredSite().noShop ? [] : goLiveProblems();
  if (connectProblem) liveProblems.push(connectProblem);
  const feeds = !site().showcase && hasOrderPolicies(site())
    ? { count: (await feedPieces(getD1()).catch(() => [])).filter((p) => feedable(p, origin)).length, open: await feedsOpen(getD1()).catch(() => false) }
    : null;
  const status = await getShopStatus(getD1());
  const cart = hasOrderPolicies(site());
  const requestMode = cart && !connect && !status.live && liveProblems.length
    ? await paymentRequestMode(getD1()).catch(() => 'manual' as const)
    : undefined;
  return (
    <div className={styles.page}>
      <h1 className={ui.title}>Settings</h1>
      <RevealOnHash />
      <details className={ui.disclosure}>
        <summary>Jump to a settings section</summary>
        <div><SettingsJump /></div>
      </details>
      <SettingsGroup id="settings-selling">
        {stripe && (
          <section className={ui.section} id="stripe-connect" aria-labelledby="stripe-connect-title" style={{ scrollMarginTop: '5rem' }}>
            <h2 id="stripe-connect-title" className={ui.sectionTitle}>Set up payments</h2>
            <p className={ui.sectionHelp}>{connect?.mode === 'live' ? PAYMENTS_LIVE_LINE : PAYMENTS_MODE_LINE}</p>
            <p role="status">{paymentsStatusLine(stripe, canOnboard, connect?.email, connect?.mode)}</p>
            {connectSellerRow?.payout_failed_at && <p role="status">A payout failed. Check the payout in Stripe.</p>}
            {canOnboard && <StripeSetupButton label={paymentsButtonLabel(stripe)} />}
            {stripe === 'ready' && (
              <div className={ui.fieldActions}>
                <Link href="/" className={ui.primary}>{connect?.mode === 'live' ? 'Open shop' : 'Open test shop'}</Link>
                <a className={ui.secondary} href="https://dashboard.stripe.com/">Open Stripe Dashboard</a>
              </div>
            )}
            {shareExempt ? <p>publiSH takes no share of this shop&rsquo;s sales. Stripe charges its card fees separately.</p> : <div className={styles.salesShare}>
              <h3>publiSH&rsquo;s share of sales</h3>
              {connectSellerRow?.account_id && (
                <p>
                  {feeShare
                    ? `This month’s paid sales total ${feeDollars(feeShare.salesCents)} after refunds. Of that, ${feeDollars(feeShare.feeCents)} goes to publiSH.`
                    : 'This month’s totals are temporarily unavailable.'}
                </p>
              )}
              <p>{feeBandsText()}</p>
              <details>
                <summary>How do unpaid checkouts and refunds affect the share?</summary>
                <p>{SHOP_SHARE_HOLDS}</p>
                <p>{overlappingCheckoutExample()}</p>
                <p>{SHOP_SHARE_SALES}</p>
                <p>{SHOP_SHARE_REFUNDS}</p>
              </details>
            </div>}
          </section>
        )}
        <GoLiveCard
          siteName={site().name}
          status={status}
          problems={liveProblems}
          shop={hasShop(configuredSite())}
          cart={cart && !configuredSite().noShop}
          requestMode={requestMode}
          connectSetup={Boolean(connect)}
        />
      </SettingsGroup>
      {!site().showcase && <ClassesCard on={!!site().classes} />}
      {/* Only a site set up with nothing for sale has this switch; a shop already sells. */}
      {!site().showcase && configuredSite().noShop && <SellingCard on={!site().noShop} terms={sellingTerms()} version={SELLING_TERMS_VERSION} unavailable={sellingUnavailable()} />}
      <details className={ui.disclosure} name="settings">
        <summary>Orders and delivery</summary>
        <div>
          <SettingsForm settings={await getSettings(getD1())} />
          <SettingsGroup id="settings-taxes">
            <TaxCard tax={await getTaxSettings(getD1())} />
          </SettingsGroup>
        </div>
      </details>
      <details id="settings-more" className={ui.disclosure} name="settings">
        <summary>Website and social links</summary>
        <div>
          {isDropStore(site()) && (
            <AnnouncementCard initial={{ text: announcement?.text ?? '', visible: !!announcement?.visible, bgColor: announcement?.bgColor ?? '#0A0A0A', textColor: announcement?.textColor ?? '#FFFFFF' }} />
          )}
          <SocialLinksCard links={social.links} saved={social.saved} />
          <ShareButtonsCard settings={share} shop={hasShop(site())} classes={!!site().classes} item={shopWords(site()).items[0]} />
          {/* publiSH's own site has no such switch: its makers pages always keep AI training crawlers away (lib/showcase.ts). */}
          {!site().showcase && <AiCrawlersCard setting={aiCrawlers} />}
          {feeds && <ProductFeedsCard origin={origin} count={feeds.count} open={feeds.open} items={shopWords(site()).items} />}
          {!site().showcase && <MarketCard listing={listing} connected={Boolean(marketConnection().key)} aiOnPlan={(site().aiCredits ?? 0) > 0} />}
          <section className={ui.section} aria-labelledby="st-pages">
            <h2 id="st-pages" className={ui.sectionTitle}>Your pages</h2>
            <ul className={ui.rows}>
              <li className={ui.row}>
                <Link href="/admin/pages" className={ui.rowLink}>
                  <span className={ui.rowText}>
                    <span className={ui.rowName}>Pages</span>
                    <span className={ui.rowMeta}>Home and maker page: sections, words, photos and layout</span>
                  </span>
                </Link>
                <CaretRight size={16} aria-hidden="true" />
              </li>
              <li className={ui.row}>
                <Link href="/admin/help" className={ui.rowLink}>
                  <span className={ui.rowText}>
                    <span className={ui.rowName}>Help</span>
                    <span className={ui.rowMeta}>How to run the shop: orders, pickup, refunds, custom prints</span>
                  </span>
                </Link>
                <CaretRight size={16} aria-hidden="true" />
              </li>
            </ul>
          </section>
        </div>
      </details>
      <details className={ui.disclosure} name="settings">
        <summary>Account, admins and downloads</summary>
        <div>
          <SettingsGroup id="settings-account">
            <AdminPasswordGate />
            <AdminsCard initial={await adminsData()} />
          </SettingsGroup>
          <ExportCard />
        </div>
      </details>
    </div>
  );
}
