'use client';

import { useEffect, useState } from 'react';
import { localNow } from '@/lib/builder/when';

/** The minute it is on the site's clock ("YYYY-MM-DDTHH:MM"), kept current while the editor is open. */
export function useSiteMinute(timeZone = 'UTC'): string {
  const [now, setNow] = useState(() => localNow(Date.now(), timeZone));
  useEffect(() => {
    const tick = () => setNow(localNow(Date.now(), timeZone));
    tick();
    const t = setInterval(tick, 30_000);
    return () => clearInterval(t);
  }, [timeZone]);
  return now;
}
