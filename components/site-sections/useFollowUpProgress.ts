'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { FOLLOW_UP_BATCH, type FollowUpChange, type FollowUpProgress } from '@/lib/ai/review-types';

export function useFollowUpProgress(url: string, initial: FollowUpProgress) {
  const [progress, setProgress] = useState(initial);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const pending = useRef(new Map<string, FollowUpChange>());
  const saving = useRef<Promise<boolean> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    if (saving.current) return saving.current;
    if (!pending.current.size) return Promise.resolve(true);
    setStatus('saving');
    saving.current = (async () => {
      while (pending.current.size) {
        const batch = [...pending.current.values()].slice(0, FOLLOW_UP_BATCH);
        for (const { key } of batch) pending.current.delete(key);
        try {
          const body = JSON.stringify(batch);
          const response = await fetch(url, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body,
            keepalive: new TextEncoder().encode(body).length <= 60 * 1024,
          });
          if (!response.ok) throw new Error('Could not save');
        } catch {
          // Keep the latest edit to each field if another one came in while this batch was saving.
          for (const change of batch) pending.current.set(change.key, { ...change, ...pending.current.get(change.key) });
          setStatus('error');
          return false;
        }
      }
      setStatus('saved');
      return true;
    })().finally(() => {
      saving.current = null;
    });
    return saving.current;
  }, [url]);

  function update(changes: FollowUpChange[]) {
    if (!changes.length) return;
    setProgress((current) => {
      const next = { ...current };
      for (const { key, ...fields } of changes) next[key] = { ...next[key], ...fields };
      return next;
    });
    for (const change of changes) pending.current.set(change.key, { ...pending.current.get(change.key), ...change });
    setStatus('saving');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 550);
  }

  useEffect(() => {
    function warn(e: BeforeUnloadEvent) {
      if (!pending.current.size && !saving.current) return;
      void flush();
      e.preventDefault();
      e.returnValue = '';
    }
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      void flush();
    };
  }, [flush]);

  return { progress, status, update, flush };
}
