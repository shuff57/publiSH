// What the invite form (components/showcase/JoinForm.tsx) and its checks (lib/join-request.ts) share. No
// imports on purpose: the form is a client component, and importing lib/join-request.ts there would put
// every hosted site's settings (lib/sites.ts) into the visitor's browser.
export const KIND_LABELS = {
  shops: 'I sell things (a shop)',
  food: 'Food and drink',
  services: 'Services: appointments, repairs, lessons',
  events: 'Events, classes and workshops',
} as const;

export const KINDS = ['shops', 'food', 'services', 'events'] as const;
export const TONES = ['warm', 'plain', 'bold', 'quiet'] as const;
export const LIMITS = { name: 90, email: 254, offer: 600, city: 120, hours: 300, domain: 120 } as const;

export const TONE_LABELS = { warm: 'Warm and friendly', plain: 'Plain and clear', bold: 'Bold', quiet: 'Quiet and refined' } as const;
