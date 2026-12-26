import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { checkStopToken } from '@/lib/review-optout';
import StopPage from '../StopPage';

// "Don't ask me again" from a Google review email (the day after a class, or "Send a review link"): its link carries a
// signed token, not an order (lib/review-optout.ts). Opening the link only shows this page: the button does the
// stopping, so a mail scanner that follows links changes nothing. Never indexed. A token this site didn't sign is a 404;
// one that can't be checked (no AUTH_SECRET) still shows the page, and the button says it can't save just now.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Stop review emails', robots: { index: false, follow: false } };

export default async function StopGoogleAsksPage({ params }: { params: Promise<{ sig: string }> }) {
  const { sig } = await params;
  if ((await checkStopToken(sig)) === 'unknown') notFound();
  return <StopPage action={`/api/review/stop/${sig}`} />;
}
