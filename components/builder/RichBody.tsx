import Link from 'next/link';
import { paragraphs, parseInline, type Inline } from '@/lib/builder/rich-text';

function nodes(list: Inline[]): React.ReactNode[] {
  return list.map((n, i) => {
    switch (n.t) {
      case 'text':
        return n.v;
      case 'br':
        return <br key={i} />;
      case 'b':
        return <strong key={i}>{nodes(n.c)}</strong>;
      case 'i':
        return <em key={i}>{nodes(n.c)}</em>;
      case 'a':
        return n.href.startsWith('/') || n.href.startsWith('#') ? (
          <Link key={i} href={n.href}>{nodes(n.c)}</Link>
        ) : (
          <a key={i} href={n.href} rel="noopener noreferrer">{nodes(n.c)}</a>
        );
    }
  });
}

/** Rich text as paragraphs. Built from tokens (lib/builder/rich-text), never from HTML. */
export default function RichBody({ src, className }: { src: string; className?: string }) {
  return (
    <>
      {paragraphs(src).map((p, i) => (
        <p key={i} className={className}>{nodes(parseInline(p))}</p>
      ))}
    </>
  );
}
