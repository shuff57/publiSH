import { notFound } from 'next/navigation';
import ShopDomain from '@/components/admin-ui/ShopDomain';
import { shopDomainAvailable } from '@/lib/shop-domain-client';
import { site } from '@/lib/site';

export const metadata = { title: 'Domain' };

export default function DomainPage() {
  if (!shopDomainAvailable()) notFound();
  return <ShopDomain platformAddress={site().legal.siteUrl} />;
}
