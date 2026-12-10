import { jsonLdText } from '@/lib/structured-data';

/** Structured data for search engines (lib/structured-data.ts). Escaped so no text can end the script tag. */
export default function JsonLd({ data }: { data: unknown }) {
  if (!data || (Array.isArray(data) && data.length === 0)) return null;
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(data) }} />;
}
