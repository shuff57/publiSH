'use client';

import { createContext, useContext } from 'react';
import { SITES, DEFAULT_SITE, type SiteConfig } from '@/lib/sites';
import type { PublicSite } from '@/lib/site';

const d: SiteConfig = SITES[DEFAULT_SITE];
const fallback: PublicSite = { key: DEFAULT_SITE, name: d.name, logo: d.logo, wordmark: d.wordmark, contactForm: d.contactForm, contactFields: d.contactFields, contactButton: d.contactButton ?? 'Send message', supportEmail: d.legal.supportEmail };
const SiteContext = createContext<PublicSite>(fallback);

/** The site's name and logos for client components, from the root layout (lib/site.ts publicSite()). */
export default function SiteProvider({ site, children }: { site: PublicSite; children: React.ReactNode }) {
  return <SiteContext.Provider value={site}>{children}</SiteContext.Provider>;
}

export function useSite(): PublicSite {
  return useContext(SiteContext);
}
