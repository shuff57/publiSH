// A hero's moving photo, over the still one: the platform's hero and a drop shop's (components/storefront/drop) draw it.
import s from './sections.module.css';

/** A same-site .mp4/.webm only (never another site's file), muted and looping. */
export const HERO_VIDEO = /^\/(?!\/)[\w./%-]+\.(mp4|webm)$/i;

export default function HeroVideo({ src, poster, className, focus }: { src: string; poster: string; className?: string; focus?: string }) {
  if (!HERO_VIDEO.test(src)) return null;
  // Decoration over the photo, which carries the description: hidden from screen readers.
  return <video className={[s.heroVideo, className].filter(Boolean).join(' ')} style={focus ? { objectPosition: focus } : undefined} src={src} poster={poster || undefined} autoPlay muted loop playsInline preload="auto" aria-hidden="true" />;
}
