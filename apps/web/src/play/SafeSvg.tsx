/** Renders an SVG string into DOM exclusively through the allow-list sanitiser. */

import { useEffect, useRef } from 'react';
import { svgElementFrom } from '../stings/sanitize';

export function SafeSvg({ svg, className }: { svg: string; className?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.replaceChildren();
    const node = svgElementFrom(svg);
    if (node) el.appendChild(node);
  }, [svg]);

  return <div ref={ref} className={className} />;
}
