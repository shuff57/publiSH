import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getD1 } from '@/lib/db';
import StopPage from '../../stop/StopPage';

// "Don't ask me again" from an order's review email (lib/review-optout.ts). Opening the link only shows this page: the
// button does the stopping, so a mail scanner that follows links changes nothing. Never indexed.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Stop review emails', robots: { index: false, follow: false } };

export default async function StopReviewEmailsPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(token)) notFound();
  const row = await getD1().prepare('SELECT 1 AS x FROM orders WHERE review_token = ?').bind(token).first();
  if (!row) notFound();
  return <StopPage action={`/api/review/${encodeURIComponent(token)}/stop`} />;
}
