'use client';

// Home's button into "Make it yours": straight to the step they are on, in the editor. If the start can't be saved,
// or before the page is ready, it is a plain link to the list of steps.
import Link from 'next/link';
import { ArrowRight } from '@phosphor-icons/react';
import type { TourView } from '@/lib/make-it-yours';
import { useTour } from './useTour';

export default function StartGuide({ tour: initial, className }: { tour: TourView; className: string }) {
  const { tour, busy, act } = useTour(initial);
  return (
    <Link href="/admin/get-started" className={className} aria-busy={busy || undefined}
      onClick={async (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        if (busy) return;
        const now = tour.started ? tour : await act({ action: 'start' });
        window.location.assign(now?.current?.href ?? '/admin/get-started');
      }}>
      {tour.started ? 'Keep going' : 'Start'} <ArrowRight size={20} weight="bold" aria-hidden="true" />
    </Link>
  );
}
