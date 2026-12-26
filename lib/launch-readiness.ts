import type { HostedSite } from '@/lib/trials';

export interface LaunchReadiness {
  contact: 'form' | 'email' | null;
  domainRequested: boolean;
}

export function needsLaunchReview(boardManaged: boolean, site: Pick<HostedSite, 'status' | 'billing' | 'stripeSubscriptionId'>): boolean {
  return boardManaged && site.status !== 'customer' && !site.billing && !site.stripeSubscriptionId;
}

export function needsHostedApproval(readiness: LaunchReadiness, domain: 'pending' | 'verified' | undefined): boolean {
  return domain !== 'verified' && (domain === 'pending' || readiness.domainRequested);
}

export async function readLaunchReadiness(url: string, fetchImpl: typeof fetch = fetch): Promise<LaunchReadiness | null> {
  try {
    const res = await fetchImpl(`${url.replace(/\/$/, '')}/api/publish/launch-readiness`, {
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<LaunchReadiness>;
    if ((data.contact !== 'form' && data.contact !== 'email' && data.contact !== null) || typeof data.domainRequested !== 'boolean') return null;
    return { contact: data.contact, domainRequested: data.domainRequested };
  } catch {
    return null;
  }
}

export function launchIssue(
  readiness: LaunchReadiness | null,
  domain: 'pending' | 'verified' | undefined,
  contactTested: boolean,
  hostedApproved: boolean,
) {
  if (!readiness) return 'launch_unavailable';
  if (!readiness.contact) return 'launch_no_contact';
  if (!contactTested) return 'launch_contact_unconfirmed';
  if (needsHostedApproval(readiness, domain) && !hostedApproved) return 'launch_domain_unconfirmed';
  return null;
}
