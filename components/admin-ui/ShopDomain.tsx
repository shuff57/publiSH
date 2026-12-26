'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowSquareOut, CheckCircle, CopySimple, Globe } from '@phosphor-icons/react';
import { domainApexMessage, type CloudflareCleanup, type CloudflareConflict, type DomainReply, type DomainView } from '@/lib/shop-domain-types';
import { domainProviders, type DomainProviderGuide } from '@/lib/shop-domain-providers';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './ShopDomain.module.css';

const statusText = {
  proof: 'Waiting for your TXT record',
  securing: 'Waiting for your website address',
  connected: 'Connected',
  ready: 'Ready for when your site goes live',
  removing: 'Disconnecting',
};

type Domain = NonNullable<DomainView['domain']>;
/** For `cloudflare_finish`: `retry` while another update holds the lock, `unreached` with no answer to act on. */
type Outcome = 'done' | 'retry' | 'unreached';
type RequestDomain = (body: { action: string; [field: string]: unknown }, background?: boolean) => Promise<Outcome>;

function CopyValue({ value }: { value: string }) {
  const [feedback, setFeedback] = useState('');
  return <div className={styles.copy}>
    <code>{value}</code>
    <button type="button" title="Copy value" aria-label={`Copy ${value}`} onClick={async () => {
      try { await navigator.clipboard.writeText(value); setFeedback('Copied'); }
      catch { setFeedback('Select and copy the text above.'); }
    }}><CopySimple size={17} aria-hidden="true" /></button>
    <span role="status">{feedback}</span>
  </div>;
}

function ShareSteps({ hostname, text }: { hostname: string; text: string }) {
  const [copied, setCopied] = useState('');
  return <details className={styles.share}>
    <summary>Send these steps to whoever manages your domain</summary>
    <div className={styles.actions}>
      <button type="button" className={ui.secondary} onClick={async () => {
        try { await navigator.clipboard.writeText(text); setCopied('Steps copied'); }
        catch { setCopied('Open the steps in your email app to copy them.'); }
      }}>Copy steps</button>
      <a className={ui.secondary} href={`mailto:?subject=${encodeURIComponent(`Connect ${hostname} to publiSH`)}&body=${encodeURIComponent(text)}`}>Open in email</a>
    </div>
    {copied && <p role="status">{copied}</p>}
  </details>;
}

/** The address in front of or behind the connected one, which the owner can forward at their provider if they like. */
function Forwarding({ domain }: { domain: Domain }) {
  const from = domain.bare ?? (domain.apex ? `www.${domain.hostname}` : undefined);
  if (!from) return null;
  const zone = domain.bare ?? domain.hostname;
  const provider: DomainProviderGuide | undefined = domain.dns?.zone === zone && domain.dns.provider ? domainProviders[domain.dns.provider] : undefined;
  const steps = domain.bare ? provider?.forwarding : provider?.wwwForwarding;
  const help = domain.bare ? provider?.forwardingHelp : provider?.wwwForwardingHelp;
  const destination = `https://${domain.hostname}`;
  const warning = `Forwarding ${from} is optional. It can replace a website already at this address or interrupt email that uses this address as its mail server. Check with your email provider before making this change.`;
  return <details className={styles.share}>
    <summary>Optional forwarding for {from}</summary>
    <p className={styles.warning}>{warning}</p>
    <p>{steps ?? `In your provider’s domain settings, set up website forwarding for ${from}. Use an HTTPS redirect if offered.`}</p>
    <div className={styles.destination}><CopyValue value={destination} /></div>
    {help && <p><a href={help} target="_blank" rel="noreferrer">{provider!.name} forwarding guide <ArrowSquareOut size={13} aria-hidden="true" /></a></p>}
    <p>Try both addresses in your browser. Leave your email records as they are.</p>
    <ShareSteps hostname={domain.hostname} text={`${warning}
Please forward ${from} to ${destination} if appropriate. ${steps ?? 'Use website forwarding in the domain settings.'}
Keep all email records.${help ? `
${help}` : ''}`} />
  </details>;
}

function ManualDomainSetup({ domain }: { domain: Domain }) {
  const proof = domain.phase === 'proof';
  const provider: DomainProviderGuide | undefined = domain.dns?.provider ? domainProviders[domain.dns.provider] : undefined;
  const records = proof
    ? [{ type: 'TXT', name: `_publish.${domain.hostname}`, value: domain.proof ?? '' }]
    : domain.records;
  const hostLabel = provider?.host ?? 'Name';
  const valueLabel = provider?.target ?? 'Value';
  const zone = domain.dns?.zone;
  const recordName = (name: string) => {
    const full = name.replace(/\.$/, '');
    if (!zone || !provider) return full;
    if (full === zone) return '@';
    return full.endsWith(`.${zone}`) ? full.slice(0, -zone.length - 1) : full;
  };
  const step = proof ? 'Add a record to confirm you own this domain.' : 'Add these records to connect your website.';
  const menus = provider ? `In ${provider.name}, open ${provider.menus}.` : 'Sign in where you manage your domain. Open DNS settings and choose Add record.';
  const catchAll = 'First look for a catch-all record (a name that starts with *). If there is one, ask your email or website provider before adding anything. A new record can switch the catch-all off for this address, which can stop email or a website.';
  const outage = 'An existing website at this address can go offline while the change takes effect.';
  const email = 'Leave email records alone. If your email uses this website address, check with your email provider before changing it.';
  const proxy = 'In Cloudflare, set the website record to DNS only (gray cloud). If you see an orange cloud on an existing website record, open that row to see what it points to.';
  const mail = domain.dns?.mail ?? [];
  // Only an MX says where email goes. Without one these are other names for the address, and email isn't theirs to move.
  const mailText = !mail.length ? '' : `${mail.some((record) => record.startsWith('MX '))
    ? `Email or file transfer uses ${domain.hostname} itself. A website record there would stop it, so don’t add one until your email provider has moved it to its own name.`
    : `Other names for this domain point at ${domain.hostname}, and would stop working with a website record there. If nothing uses them, delete them first. If something does, ask that provider to give them their own A record.`} Or remove this domain and enter www.${domain.hostname} instead.`;
  const conflicts = !proof ? domain.dns?.conflicts ?? [] : [];
  const conflictText = conflicts.length ? 'Remove these old website records only if you see the exact entries in your provider’s settings.' : '';
  const showProxy = !proof && (!provider || domain.dns?.provider === 'cloudflare');
  // A catch-all (*.example.com) never covers the bare domain itself.
  const share = [`Please help connect ${domain.hostname} to my publiSH shop.`, ...(mail.length ? [mailText, ...mail] : []), step, menus,
    ...(domain.apex ? [] : [catchAll]),
    ...(!proof ? [outage, email] : []), ...(showProxy ? [proxy] : []),
    ...(conflicts.length ? [conflictText, ...conflicts.map(({ type, name, value }) => `${type} ${name} → ${value}`)] : []),
    ...records.map(({ type, name, value }) => `${type}
${hostLabel}: ${recordName(name)}
${valueLabel}: ${value}`),
    ...(provider ? [provider.records] : []),
    ...(proof ? ['Please tell me when the record is saved. publiSH will show the next step after it verifies the record.'] : []),
  ].join('\n\n');

  return <>
    <h3 className={styles.step}>{proof ? 'Confirm you own this domain' : 'Connect your website'}</h3>
    {mail.length > 0 && <div className={styles.warning}>
      <p>{mailText}</p>
      <ul className={styles.conflicts}>{mail.map((record) => <li key={record}><code>{record}</code></li>)}</ul>
    </div>}
    {proof ? <p>{step}</p> : <p className={styles.warning}>{outage}</p>}
    {!domain.apex && <p className={styles.warning}>{catchAll}</p>}
    <p>{menus} {provider && <a href={provider.records} target="_blank" rel="noreferrer">{provider.name} guide <ArrowSquareOut size={13} aria-hidden="true" /></a>}</p>
    {!proof && <>
      {conflicts.length > 0 && <div className={styles.warning}>
        <p>{conflictText}</p>
        <ul className={styles.conflicts}>{conflicts.map(({ type, name, value }) =>
          <li key={JSON.stringify([type, name, value])}><code>{type} {name} → {value}</code></li>)}</ul>
      </div>}
      {showProxy && <p>{proxy}</p>}
    </>}
    <ul className={styles.records}>
      {records.map(({ type, name, value }) => {
        const state = domain.dns?.records.find((record) => record.type === type && record.name === name && record.value === value)?.state;
        return <li key={JSON.stringify([type, name, value])}>
          <div className={styles.recordType}>{type}{state && <span data-found={state === 'found'}>{state === 'found' ? 'Found' : state === 'missing' ? 'Waiting' : 'Checking'}</span>}</div>
          <div><span className={styles.recordLabel}>{hostLabel}</span><CopyValue value={recordName(name)} /></div>
          <div><span className={styles.recordLabel}>{valueLabel}</span><CopyValue value={value} /></div>
        </li>;
      })}
    </ul>
    {(!provider || !zone) && <p>If the form adds your domain to the name automatically, enter only the part before your domain.</p>}
    <p>{!proof && `${email} `}We check automatically. Changes can take up to 48 hours.</p>
    {!proof && domain.emailOnConnect && <p>We’ll email you when this address is live.</p>}
    <ShareSteps hostname={domain.hostname} text={share} />
  </>;
}

function DomainSetup({ domain }: { domain: Domain }) {
  switch (domain.phase) {
    case 'connected': return <><p>Your website is live at this address.</p><Forwarding domain={domain} /></>;
    case 'ready': return <p>Your domain is verified and will become your address when your shop goes live.{domain.emailOnConnect && ' We’ll email you when it’s live.'}</p>;
    case 'removing': return <p>Your shop is switching back to its publiSH address. This can take a few minutes.</p>;
    default: if (domain.cloudflareAdded) return <><p>Your records are added in Cloudflare. It can take up to 30 minutes for them to show up. We check automatically, so there is nothing else to do.</p>
      {domain.emailOnConnect && <p>We’ll email you when this address is live.</p>}</>;
    return domain.dns?.zone === domain.hostname && !(domain.apex && domain.dns.provider === 'cloudflare')
      ? <p className={styles.warning}>{domainApexMessage(domain.hostname)}</p>
      : <ManualDomainSetup domain={domain} />;
  }
}

function CloudflareRecordsToRemove({ cleanup, dismiss, disabled }: { cleanup: CloudflareCleanup; dismiss?: () => void; disabled?: boolean }) {
  return <div className={styles.warning}>
    <p>{dismiss ? 'Open Cloudflare DNS.' : 'After removing your domain here, open Cloudflare DNS.'} Delete any records below that still match and have the comment <strong>{cleanup.comment}</strong>. Keep your email records.</p>
    <ul className={styles.conflicts}>{cleanup.records.map(({ type, name, value }) =>
      <li key={JSON.stringify([type, name, value])}><code>{type} {name} → {value}</code></li>)}</ul>
    {dismiss && <button type="button" className={ui.secondary} disabled={disabled} onClick={dismiss}>Dismiss DNS instructions</button>}
  </div>;
}

const postDomain = (body: object) => fetch('/api/admin/domain', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

/** A real form post to publiSH: its Origin header is how publiSH knows this shop's page started the sign-in. */
function startCloudflare({ action, ticket }: NonNullable<DomainReply['cloudflareAuthorization']>) {
  const form = document.createElement('form');
  form.method = 'post';
  form.action = action;
  const field = document.createElement('input');
  field.type = 'hidden';
  field.name = 'ticket';
  field.value = ticket;
  form.appendChild(field);
  // The reset-password and invite pages set referrer "no-referrer", which outlives them in a move inside the app and
  // makes the form post say "Origin: null". A newer tag puts the site's own policy back (next.config.ts).
  const referrer = document.createElement('meta');
  referrer.name = 'referrer';
  referrer.content = 'strict-origin-when-cross-origin';
  document.head.appendChild(referrer);
  document.body.appendChild(form);
  form.submit();
  form.remove();
}

// No answer, or one that says nothing about the approval: signed out, rate limited, or the service is down.
const unanswered = (status: number) => status >= 500 || status === 401 || status === 403 || status === 429;

export default function ShopDomain({ platformAddress }: { platformAddress: string }) {
  const [view, setView] = useState<DomainView>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [hostname, setHostname] = useState('');
  const [removing, setRemoving] = useState(false);
  const [connect, setConnect] = useState<{ provider: string; proof: string }>();
  const [returned, setReturned] = useState(false);
  const [cloudflareConflicts, setCloudflareConflicts] = useState<CloudflareConflict[]>([]);
  const [cloudflareReturning, setCloudflareReturning] = useState(false);
  const [cloudflareUnfinished, setCloudflareUnfinished] = useState(false);
  const [cloudflareTry, setCloudflareTry] = useState(0);
  const inFlight = useRef(false);
  const request = useCallback<RequestDomain>(async (body, background = false) => {
    if (inFlight.current) return 'retry';
    inFlight.current = true;
    if (!background) { setBusy(true); setError(''); }
    if (['cloudflare_start', 'remove', 'start'].includes(body.action)) setCloudflareConflicts([]);
    try {
      const res = await postDomain(body);
      const data = await res.json() as DomainReply;
      if (data.cloudflareAuthorization) {
        startCloudflare(data.cloudflareAuthorization);
        return 'done';
      }
      if (data.cloudflareConflicts) setCloudflareConflicts(data.cloudflareConflicts);
      const outcome = unanswered(res.status) ? 'unreached' : data.retryCloudflare ? 'retry' : 'done';
      if (!data.view && body.action === 'cloudflare_finish' && outcome === 'done') {
        // Only to draw the page. Its failure says nothing about the answer already in hand.
        data.view = await postDomain({ action: 'status' }).then((status) => status.json() as Promise<DomainReply>)
          .then((status) => status.view, () => undefined);
      }
      if (data.view) {
        setView(data.view);
        if (!data.view.domain) setRemoving(false);
      }
      if (body.action === 'connect-options' || body.action === 'connect') {
        const proof = data.view?.domain?.proof;
        setConnect(data.connect && proof ? { provider: data.connect.provider, proof } : undefined);
        if (res.ok && body.action === 'connect' && data.connect?.url) window.location.assign(data.connect.url);
      }
      if (!background && (data.error || !res.ok)) setError(data.error ?? 'Open your shop admin and try again.');
      return outcome;
    } catch {
      if (!background) setError('The domain service is unavailable. Try again.');
      return 'unreached';
    } finally {
      inFlight.current = false;
      if (!background) setBusy(false);
    }
  }, []);
  useEffect(() => {
    const state = new URLSearchParams(window.location.hash.slice(1)).get('cloudflare');
    if (!state) {
      const url = new URL(window.location.href);
      const fromProvider = url.searchParams.get('domain-connect') === 'return';
      if (fromProvider) {
        setReturned(true);
        url.searchParams.delete('domain-connect');
        window.history.replaceState(window.history.state, '', url);
      }
      void request({ action: fromProvider ? 'check' : 'status' });
      return;
    }
    let canceled = false;
    const deadline = Date.now() + 10 * 60_000;
    const finish = async () => {
      setCloudflareReturning(true);
      setCloudflareUnfinished(false);
      const outcome = await request({ action: 'cloudflare_finish', state });
      if (canceled) return;
      if (outcome === 'retry' && Date.now() < deadline) {
        timer = window.setTimeout(finish, 5000);
        return;
      }
      setCloudflareReturning(false);
      // The address keeps the sign-in until the server has answered about it, so Try again (or a reload) can finish.
      if (outcome === 'unreached') {
        setCloudflareUnfinished(true);
        void request({ action: 'status' }, true);
        return;
      }
      if (outcome === 'retry') setError('This Cloudflare sign-in expired. Try again or follow the steps below.');
      if (new URLSearchParams(window.location.hash.slice(1)).get('cloudflare') === state) {
        window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
      }
    };
    // Start after mounting so a canceled effect never consumes the approval.
    let timer = window.setTimeout(finish, 0);
    return () => {
      canceled = true;
      window.clearTimeout(timer);
    };
  }, [request, cloudflareTry]);
  const phase = view?.domain?.phase;
  const proof = view?.domain?.domainConnectAvailable ? view.domain.proof : undefined;
  useEffect(() => {
    if (proof) void request({ action: 'connect-options' }, true);
  }, [proof, request]);
  useEffect(() => {
    if (!phase || phase === 'connected' || cloudflareReturning) return;
    const check = () => {
      if (document.visibilityState === 'visible') void request({ action: 'check' }, true);
    };
    const timer = window.setInterval(check, 60_000);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [phase, cloudflareReturning, request]);

  const domain = view?.domain;
  const automatic = proof && connect?.proof === proof ? connect : undefined;
  const cleanup = view?.cloudflareCleanup;
  return <div className={styles.page}>
    <div className={ui.head}><div>
      <h1 className={ui.title}>Domain</h1>
      <p className={styles.intro}>Choose the web address customers use to find your shop.</p>
    </div></div>
    <div className={styles.layout}>
      <section aria-label="Domain connection" className={styles.panel} aria-busy={busy}>
        {error && <p className={styles.error} role="alert">{error}</p>}
        {cloudflareReturning && <p role="status">Finishing your Cloudflare connection…</p>}
        {cloudflareUnfinished && <div>
          <p>Your Cloudflare connection isn’t finished yet.</p>
          <button type="button" className={ui.primary} disabled={busy} onClick={() => setCloudflareTry((n) => n + 1)}>Try again</button>
        </div>}
        {cleanup && <CloudflareRecordsToRemove cleanup={cleanup} disabled={busy}
          dismiss={() => { void request({ action: 'cloudflare_dismiss', cleanupId: cleanup.id }); }} />}
        {!view && !cloudflareReturning && !cloudflareUnfinished && <>{!error && <p role="status">Loading domain settings…</p>}{error && <button type="button" className={ui.secondary} disabled={busy} onClick={() => request({ action: 'status' })}>Try again</button>}</>}
        {view && !view.enabled && <p>Domain setup is unavailable right now. Ask publiSH for help connecting your address.</p>}
        {view?.enabled && !domain && <form className={styles.form} onSubmit={(event) => {
          event.preventDefault();
          void request({ action: 'start', hostname });
        }}>
          <div className={styles.panelHead}><Globe size={23} aria-hidden="true" /><h2>Connect a domain you own</h2></div>
          <p>Enter your domain and we’ll walk you through connecting it at your provider. If Cloudflare runs your domain’s DNS, example.com connects as example.com. Anywhere else it connects as www.example.com. Type the www yourself to connect only that address.</p>
          <label className={styles.field}>Your domain<input name="hostname" value={hostname} onChange={(event) => setHostname(event.target.value)} placeholder="example.com" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={300} required /></label>
          <button type="submit" className={ui.primary} disabled={busy}>{busy ? 'Working…' : 'Continue'}</button>
        </form>}
        {domain && <>
          <div className={styles.panelHead}><Globe size={23} aria-hidden="true" /><h2>{domain.hostname}</h2></div>
          <p className={styles.status} data-connected={domain.phase === 'connected'} role="status">
            {domain.phase === 'connected' && <CheckCircle size={18} aria-hidden="true" />}{domain.cloudflareAdded ? 'Records added' : statusText[domain.phase]}
          </p>
          {domain.problem && domain.phase === 'proof' && <p className={styles.warning}>{domain.problem}</p>}
          {domain.problem?.startsWith('Cloudflare no longer has') && <p className={styles.warning}>This address was disconnected. Remove it here and add it again.</p>}
          {returned && (phase === 'proof' || phase === 'securing') && <p role="status">We’re checking whether your provider added the records.</p>}
          {domain.apex && domain.phase !== 'connected' && domain.phase !== 'removing' &&
            <p>This connects {domain.hostname}. www.{domain.hostname} won’t open your shop unless you forward it there yourself. You’ll find the steps here once you’re connected.</p>}
          {domain.cloudflare && !cloudflareUnfinished && <div className={styles.connect}>
            <p>Use Cloudflare for this domain? Sign in there to let publiSH add your website records.</p>
            <button type="button" className={ui.primary} disabled={busy || cloudflareReturning} onClick={() => request({ action: 'cloudflare_start' })}>Connect with Cloudflare</button>
          </div>}
          {cloudflareConflicts.length > 0 && <ul className={styles.conflicts}>
            {cloudflareConflicts.map(({ type, name, value }, index) =>
              <li key={JSON.stringify([type, name, value, index])}><code>{type} {name} → {value}</code></li>)}
          </ul>}
          {automatic ? <>
            <div className={styles.automatic}>
              <p>{automatic.provider} will ask you to approve the changes. An existing website at {domain.hostname} may go offline during the switch. If email uses that address, check with your email provider first.</p>
              <button type="button" className={ui.primary} disabled={busy} onClick={() => request({ action: 'connect' })}>Connect with {automatic.provider}</button>
            </div>
            <details className={styles.share}>
              <summary>Add the records yourself</summary>
              <DomainSetup key={domain.phase} domain={domain} />
            </details>
          </> : <DomainSetup key={domain.phase} domain={domain} />}
          {domain.phase === 'removing' && domain.cloudflareCleanup && <CloudflareRecordsToRemove cleanup={domain.cloudflareCleanup} />}
          <div className={styles.actions}>
            {view?.enabled &&
              <button type="button" className={ui.secondary} disabled={busy} onClick={() => request({ action: 'check' })}>{busy ? 'Checking…' : 'Check status'}</button>}
            {domain.phase === 'connected' && <a className={ui.secondary} href={`https://${domain.hostname}`} target="_blank" rel="noreferrer">Visit website <ArrowSquareOut size={15} aria-hidden="true" /></a>}
          </div>
          {view?.enabled && domain.phase !== 'removing' && <div className={styles.remove}>
            {!removing ? <button className={styles.removeLink} type="button" onClick={() => setRemoving(true)}>Remove domain</button> :
              <>
                <p>Remove this domain and use your publiSH address? Review the website records you added at your domain provider. Keep any records you use for email or other services.</p>
                {domain.cloudflareCleanup && <CloudflareRecordsToRemove cleanup={domain.cloudflareCleanup} />}
                <div className={styles.actions}>
                  <button type="button" className={ui.danger} disabled={busy} onClick={() => request({ action: 'remove', confirmed: true })}>Remove domain</button>
                  <button type="button" className={ui.secondary} disabled={busy} onClick={() => setRemoving(false)}>Keep domain</button>
                </div>
              </>}
          </div>}
        </>}
      </section>
      <aside className={styles.aside}>
        <span className={styles.sideIcon}><Globe size={21} aria-hidden="true" /></span>
        <h2>Your publiSH address</h2>
        <a href={platformAddress} target="_blank" rel="noreferrer">{new URL(platformAddress).hostname}<ArrowSquareOut size={15} aria-hidden="true" /></a>
        <p>Keep using this address to sign in to your shop admin.</p>
      </aside>
    </div>
  </div>;
}
