// The most each field of a drop store's contact form takes (components/storefront/drop/ContactForm.tsx and
// app/api/contact). No imports: the form in the browser reads it too.
export const CONTACT_LIMITS = { name: 100, email: 254, message: 4000 } as const;
