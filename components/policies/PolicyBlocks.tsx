import { inlineNodes } from '@/components/builder/RichBody';
import { parseInline } from '@/lib/builder/rich-text';
import type { Block } from '@/lib/policy-blocks';

/**
 * An edited copy of a policy as the visitor sees it (and as the editor's preview shows it): the same
 * headings, paragraphs and lists the page itself uses, built from the page builder's three marks. Never HTML.
 * The blocks already have the site's details filled in (fillBlocks).
 */
export default function PolicyBlocks({ blocks }: { blocks: Block[] }) {
  return (
    <>
      {blocks.map((b, i) =>
        b.t === 'h2' ? (
          <h2 key={i} id={b.id}>{inlineNodes(parseInline(b.text))}</h2>
        ) : b.t === 'p' ? (
          <p key={i}>{inlineNodes(parseInline(b.text))}</p>
        ) : (
          <ul key={i}>
            {b.items.map((it, j) => (
              <li key={j}>{inlineNodes(parseInline(it))}</li>
            ))}
          </ul>
        )
      )}
    </>
  );
}
