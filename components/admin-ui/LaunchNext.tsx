'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

type Progress = { done: number; total: number; nextNumber: number | null; next: string | null };

// Only load progress on the offline receipt and payment setup screen.
// A slow or unavailable checklist never blocks the primary action.
export function useLaunchProgress(enabled: boolean) {
  const [progress, setProgress] = useState<Progress | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch('/api/admin/launch-progress', { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) return;
        const result = await response.json() as { success: boolean; data: Progress };
        if (!controller.signal.aborted && result.success) setProgress(result.data);
      } catch {
        // The checklist itself is still reachable.
      }
    }
    void load();
    return () => controller.abort();
  }, [enabled]);
  return enabled ? progress : null;
}

export default function LaunchNext() {
  const progress = useLaunchProgress(true);
  return <LaunchLink progress={progress} />;
}

export function LaunchLink({ progress, primary }: { progress: Progress | null; primary?: boolean }) {
  return (
    <Link href="/admin/get-started#checklist" className={`${primary ? ui.primary : ui.secondary} ${ui.launchNext}`}>
      <span>{progress?.next ? 'Continue launch checklist' : 'View launch checklist'}</span>
      {progress && <small>
        {progress.next && <>Task {progress.nextNumber} · {progress.next} · </>}
        {progress.done} of {progress.total} done
      </small>}
    </Link>
  );
}
