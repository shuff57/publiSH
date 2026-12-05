'use client';

// For the sandbox's preview frame (app/demo/[key]/canvas): the demo's sample contact form, and the
// look this tab "published" from a template (components/showcase/SandboxEditor.tsx), which a real
// site would keep as its site style.
import { useEffect, useState } from 'react';
import { SampleFormContext } from '@/components/ContactEmbed';
import { themeCss, validateTheme } from '@/lib/site-theme';
import { sandboxKeys } from './SandboxEditor';

export function SampleForms({ children }: { children: React.ReactNode }) {
  return <SampleFormContext.Provider value={true}>{children}</SampleFormContext.Provider>;
}

export function PublishedLook({ templateKey }: { templateKey: string }) {
  const [css, setCss] = useState('');
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(sandboxKeys(templateKey).look);
      const v = raw ? validateTheme(JSON.parse(raw)) : null;
      // Applying this tab's published look once, after load, is the point of this effect.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (v?.ok) setCss(themeCss(v.value));
    } catch {}
  }, [templateKey]);
  return css ? <style dangerouslySetInnerHTML={{ __html: css }} /> : null;
}
