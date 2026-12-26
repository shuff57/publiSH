import EtsyImport from '@/components/admin-ui/EtsyImport';

export const metadata = { title: 'Import from Etsy' };

// Admin → Pieces → Import from Etsy (lib/etsy-hosted.ts): Etsy's listings download becomes hidden draft pieces.
export default function ImportFromEtsyPage() {
  return <EtsyImport />;
}
