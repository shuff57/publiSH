import Link from '@/components/SiteLink';
import { paragraphs, parseInline, type Inline } from '@/lib/builder/rich-text';

export function inlineNodes(list: Inline[]): React.ReactNode[] {
  return list.map((n, i) => {
    switch (n.t) {
      case 'text':
        return n.v;
      case 'br':
        return <br key={i} />;
      case 'b':
        return <strong key={i}>{inlineNodes(n.c)}</strong>;
      case 'i':
        return <em key={i}>{inlineNodes(n.c)}</em>;
      case 'm':
        return <mark key={i} data-part="mark">{inlineNodes(n.c)}</mark>;
      case 'a':
        return n.href.startsWith('/') || n.href.startsWith('#') ? (
          <Link key={i} href={n.href}>{inlineNodes(n.c)}</Link>
        ) : (
          <a key={i} href={n.href} rel="noopener noreferrer">{inlineNodes(n.c)}</a>
        );
    }
  });
}

/** Rich text as paragraphs. Built from tokens (lib/builder/rich-text), never from HTML. */
export default function RichBody({ src, className }: { src: string; className?: string }) {
  return (
    <>
      {paragraphs(src).map((p, i) => (
        <p key={i} className={className}>{inlineNodes(parseInline(p))}</p>
      ))}
    </>
  );
}
