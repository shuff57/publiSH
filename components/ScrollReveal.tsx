'use client';

import { useEffect, useRef, ReactNode } from 'react';

interface ScrollRevealProps {
  children: ReactNode;
  /** Delay before animation starts (ms) */
  delay?: number;
  /** Direction the element slides in from */
  from?: 'bottom' | 'left' | 'right' | 'fade';
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Wraps children in an element that fades + slides into view when
 * it enters the viewport (IntersectionObserver).
 * Respects prefers-reduced-motion: on reduce, the animation is skipped.
 */
export default function ScrollReveal({
  children,
  delay = 0,
  from = 'bottom',
  className,
  style,
}: ScrollRevealProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    // Respect reduced-motion
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      el.style.opacity = '1';
      el.style.transform = 'none';
      return;
    }

    const translate: Record<string, string> = {
      bottom: 'translateY(36px)',
      left: 'translateX(-40px)',
      right: 'translateX(40px)',
      fade: 'none',
    };

    // Set initial hidden state
    el.style.opacity = '0';
    el.style.transform = translate[from];
    el.style.transition = `opacity 0.7s ease ${delay}ms, transform 0.7s ease ${delay}ms`;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            el.style.opacity = '1';
            el.style.transform = 'none';
            observer.unobserve(el);
          }
        });
      },
      { threshold: 0.12 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [delay, from]);

  return (
    <div ref={ref} className={className} style={style}>
      {children}
    </div>
  );
}
