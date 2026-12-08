import { getD1 } from '@/lib/db';
import { builtInMetadata } from '@/lib/site-pages';
import { getPublicPiece } from '@/lib/catalog';
import BuiltPage from '@/components/site-sections/BuiltPage';
import { site } from '@/lib/site';
import { shopWords } from '@/lib/shop-words';

// Laid out in Admin → Pages → Bespoke pieces & repairs; reads ?piece= and ?topic= per request.
export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  return builtInMetadata(getD1(), 'custom', shopWords(site()).custom);
}

export default async function CustomPage({ searchParams }: { searchParams: Promise<{ piece?: string; topic?: string }> }) {
  const { piece: slug, topic } = await searchParams;
  const found = slug ? await getPublicPiece(getD1(), slug) : null;
  const prefill = found
    ? `I would like the ${found.piece.name} from ${found.menu.title}. `
    : topic === 'repair'
      ? 'A repair or replacement part: what it is, what broke, and the measurements if you have them. '
      : '';
  return <BuiltPage pageKey="custom" title={shopWords(site()).custom} ctx={{ bespokePrefill: prefill }} />;
}
