import { NextResponse } from 'next/server';
import { stripeOnboardingLink } from '@/lib/stripe-connect';

export async function stripeOnboardingResponse(key: string, account: string, origin: string, json = false) {
  const link = await stripeOnboardingLink(key, account, origin);
  const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
  return json ? NextResponse.json({ url: link }, { headers }) : NextResponse.redirect(link, { status: 303, headers });
}
