/**
 * Strict allow-list SVG sanitiser. Imported stings become live DOM in the
 * output window and the control preview, so nothing is trusted: the input is
 * parsed as XML (never as HTML, never executed) and a NEW tree is built that
 * holds only the elements, attributes and values listed here.
 *
 * Out by construction: `<script>`, `<foreignObject>`, `<iframe>`, `<a>`,
 * SMIL (`<animate>`, `<set>`), filters, event-handler attributes, external or
 * `javascript:` references, `<style>` sheets (their plain rules are resolved
 * onto the elements they select, then the sheet is dropped: a sheet inside
 * inline SVG would otherwise style the whole page), `@import`, `@font-face`,
 * and every `url()` that is not a same-document `#id`.
 */

import { STING_LIMITS } from './types';

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

const ELEMENTS = new Set([
  'svg',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'defs',
  'linearGradient',
  'radialGradient',
  'stop',
  'clipPath',
  'mask',
  'symbol',
  'use',
  'text',
  'tspan',
  'image',
]);

/** Dropped without being reported: harmless metadata. */
const QUIET = new Set(['title', 'desc', 'metadata', 'style']);

/** Geometry elements a draw-on can trace. */
export const SHAPE_SELECTOR = 'path,rect,circle,ellipse,line,polyline,polygon';

/** Presentation properties, allowed both as attributes and inside `style`. */
const PRESENTATION = new Set([
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-opacity',
  'opacity',
  'color',
  'clip-path',
  'clip-rule',
  'mask',
  'stop-color',
  'stop-opacity',
  'display',
  'visibility',
  'paint-order',
  'vector-effect',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-anchor',
  'dominant-baseline',
  'letter-spacing',
]);

const ATTRIBUTES = new Set([
  ...PRESENTATION,
  'id',
  'd',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'dx',
  'dy',
  'fx',
  'fy',
  'fr',
  'width',
  'height',
  'points',
  'viewBox',
  'preserveAspectRatio',
  'transform',
  'offset',
  'gradientUnits',
  'gradientTransform',
  'spreadMethod',
  'clipPathUnits',
  'maskUnits',
  'maskContentUnits',
  'pathLength',
  'textLength',
  'lengthAdjust',
]);

/** Elements whose `href` may point at another element of the same SVG. */
const LOCAL_HREF = new Set(['use', 'linearGradient', 'radialGradient']);
const LOCAL_REF = /^#([A-Za-z_][\w:.-]*)$/;
const URL_REF = /url\(\s*(['"]?)#([A-Za-z_][\w:.-]*)\1\s*\)/g;
const RASTER_DATA = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]+$/;
const FORBIDDEN_VALUE = /javascript:|vbscript:|data:|expression\(|@import|\\|\bvar\(|\b(?:image|image-set|cross-fade|element|paint|src|attr|env)\(/i;
const MAX_VALUE = 120_000;
const MAX_USE = 64;
const MAX_TEXT = 2000;

export type SanitizeResult =
  | {
      ok: true;
      /** Serialised, sanitised SVG: a single `<svg viewBox>` root. */
      svg: string;
      /** Names of what was removed (elements as `<name>`, attributes as `@name`). */
      removed: string[];
      /** Geometry elements outside `<defs>`, i.e. what a draw-on can trace. */
      shapes: number;
    }
  | { ok: false; error: string };

/** True when a presentation/geometry value holds nothing that can load or run. */
function safeValue(value: string): boolean {
  if (value.length > MAX_VALUE) return false;
  // Control characters and whitespace can split a scheme ("java\nscript:").
  const squeezed = value.replace(/[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u2028\u2029\ufeff]/g, '');
  if (FORBIDDEN_VALUE.test(squeezed)) return false;
  // Every url() must be a same-document reference.
  if (/url\(/i.test(squeezed.replace(URL_REF, ''))) return false;
  return true;
}

function parseStyle(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of text.split(';')) {
    const colon = part.indexOf(':');
    if (colon <= 0) continue;
    const name = part.slice(0, colon).trim().toLowerCase();
    const value = part
      .slice(colon + 1)
      .replace(/!\s*important\s*$/i, '')
      .trim();
    if (PRESENTATION.has(name) && value && safeValue(value)) out.set(name, value);
  }
  return out;
}

/**
 * Resolve the plain rules of the document's `<style>` sheets onto the elements
 * they select. Parsed with a constructed, never-adopted stylesheet: at-rules
 * (`@import`, `@font-face`, `@media`) are ignored and nothing is fetched.
 */
function sheetStyles(root: Element): Map<Element, Map<string, string>> {
  const out = new Map<Element, Map<string, string>>();
  if (typeof CSSStyleSheet === 'undefined') return out;
  for (const style of Array.from(root.getElementsByTagNameNS(SVG_NS, 'style'))) {
    const text = style.textContent ?? '';
    if (!text.trim() || text.length > MAX_VALUE) continue;
    let rules: CSSRuleList;
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(text);
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of Array.from(rules)) {
      if (!(rule instanceof CSSStyleRule)) continue;
      let matched: Element[];
      try {
        matched = Array.from(root.querySelectorAll(rule.selectorText));
        if (root.matches(rule.selectorText)) matched.push(root);
      } catch {
        continue;
      }
      for (let i = 0; i < rule.style.length; i++) {
        const name = rule.style[i];
        const value = rule.style.getPropertyValue(name).trim();
        if (!PRESENTATION.has(name) || !value || !safeValue(value)) continue;
        for (const el of matched) {
          let props = out.get(el);
          if (!props) out.set(el, (props = new Map()));
          props.set(name, value);
        }
      }
    }
  }
  return out;
}

function viewBoxOf(root: Element): string | null {
  const numbers = (root.getAttribute('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (numbers.length === 4 && numbers.every(Number.isFinite) && numbers[2] > 0 && numbers[3] > 0) {
    return numbers.join(' ');
  }
  const size = (name: string): number => {
    const raw = root.getAttribute(name) ?? '';
    return /^\s*[\d.]+(?:px)?\s*$/.test(raw) ? parseFloat(raw) : Number.NaN;
  };
  const width = size('width');
  const height = size('height');
  return width > 0 && height > 0 ? `0 0 ${width} ${height}` : null;
}

let serial = 0;

/**
 * Sanitise SVG text. Never throws; fails with a message a person can act on.
 * The result is safe to parse as `image/svg+xml` and adopt into a document.
 */
export function sanitizeSvg(input: string): SanitizeResult {
  if (typeof input !== 'string' || input.trim().length === 0) return { ok: false, error: 'no SVG given' };
  const bytes = new TextEncoder().encode(input).length;
  if (bytes > STING_LIMITS.svgBytes) {
    return {
      ok: false,
      error: `SVG is ${Math.ceil(bytes / 1000)} kB; the limit is ${STING_LIMITS.svgBytes / 1000} kB`,
    };
  }
  // Entity declarations can expand without bound and have no use in artwork.
  if (/<!ENTITY/i.test(input)) return { ok: false, error: 'SVG declares XML entities' };

  let source: Document;
  try {
    source = new DOMParser().parseFromString(input, 'image/svg+xml');
  } catch {
    return { ok: false, error: 'could not parse the SVG' };
  }
  const root = source.documentElement;
  if (!root || source.getElementsByTagName('parsererror').length > 0) {
    return { ok: false, error: 'not well-formed XML (is this an SVG file?)' };
  }
  if (root.namespaceURI !== SVG_NS || root.localName !== 'svg') {
    return { ok: false, error: 'the root element is not <svg>' };
  }
  const viewBox = viewBoxOf(root);
  if (!viewBox) return { ok: false, error: 'the SVG needs a viewBox (or a width and height in px)' };

  const sheet = sheetStyles(root);
  const out = document.implementation.createDocument(SVG_NS, 'svg', null);
  const removed = new Set<string>();
  const prefix = `sg${(serial++).toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}-`;
  const ids = new Map<string, string>();
  let nodes = 0;
  let uses = 0;
  let overflow = false;

  // Ids first, so forward references resolve.
  for (const el of [root, ...Array.from(root.getElementsByTagNameNS(SVG_NS, '*'))]) {
    const id = el.getAttribute('id');
    if (id && LOCAL_REF.test(`#${id}`) && !ids.has(id)) ids.set(id, `${prefix}${ids.size}`);
  }

  /** Rewrite `url(#id)` references to the prefixed ids; null when one is unknown. */
  const rewriteUrls = (value: string): string | null => {
    let missing = false;
    const next = value.replace(URL_REF, (_all, _quote: string, id: string) => {
      const mapped = ids.get(id);
      if (!mapped) missing = true;
      return `url(#${mapped ?? ''})`;
    });
    return missing ? null : next;
  };

  const copy = (from: Element, to: Element, isRoot: boolean): void => {
    const name = from.localName;
    const style = new Map<string, string>(sheet.get(from) ?? []);

    for (const attr of Array.from(from.attributes)) {
      const local = attr.localName;
      const ns = attr.namespaceURI;
      if (ns === 'http://www.w3.org/2000/xmlns/' || attr.name === 'xmlns' || attr.name.startsWith('xmlns:')) continue;
      if (attr.name === 'xml:space' || local === 'version' || local === 'class') continue;
      const value = attr.value;

      if (local === 'href' && (ns === null || ns === XLINK_NS)) {
        if (LOCAL_HREF.has(name)) {
          const match = LOCAL_REF.exec(value.trim());
          const mapped = match ? ids.get(match[1]) : undefined;
          if (mapped) to.setAttribute('href', `#${mapped}`);
          else removed.add('@href');
        } else if (name === 'image' && RASTER_DATA.test(value.trim()) && value.length <= MAX_VALUE * 2) {
          to.setAttribute('href', value.trim());
        } else {
          removed.add('@href');
        }
        continue;
      }
      if (ns !== null) {
        removed.add(`@${attr.name}`);
        continue;
      }
      if (local === 'style') {
        for (const [prop, v] of parseStyle(value)) style.set(prop, v);
        continue;
      }
      if (!ATTRIBUTES.has(local)) {
        removed.add(`@${local.slice(0, 24)}`);
        continue;
      }
      if (isRoot && (local === 'width' || local === 'height' || local === 'x' || local === 'y' || local === 'viewBox')) {
        continue;
      }
      if (local === 'id') {
        const mapped = ids.get(value);
        if (mapped) to.setAttribute('id', mapped);
        continue;
      }
      if (!safeValue(value)) {
        removed.add(`@${local}`);
        continue;
      }
      const rewritten = rewriteUrls(value);
      if (rewritten === null) removed.add(`@${local}`);
      else to.setAttribute(local, rewritten);
    }

    if (style.size > 0) {
      const parts: string[] = [];
      for (const [prop, value] of style) {
        const rewritten = rewriteUrls(value);
        if (rewritten !== null) parts.push(`${prop}:${rewritten}`);
      }
      if (parts.length > 0) to.setAttribute('style', parts.join(';'));
    }

    const textual = name === 'text' || name === 'tspan';
    for (const child of Array.from(from.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE) {
        // Text only matters inside <text>; elsewhere it is formatting whitespace.
        if (textual) to.appendChild(out.createTextNode((child.nodeValue ?? '').slice(0, MAX_TEXT)));
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const el = child as Element;
      const childName = el.localName;
      if (el.namespaceURI !== SVG_NS || !ELEMENTS.has(childName) || childName === 'svg') {
        if (!QUIET.has(childName)) removed.add(`<${childName.slice(0, 24)}>`);
        continue;
      }
      if (childName === 'use' && ++uses > MAX_USE) {
        removed.add('<use>');
        continue;
      }
      if (++nodes > STING_LIMITS.nodes) {
        overflow = true;
        return;
      }
      const next = out.createElementNS(SVG_NS, childName);
      copy(el, next, false);
      if (overflow) return;
      // An image that lost its href, or a use that lost its target, is nothing.
      if ((childName === 'image' || childName === 'use') && !next.hasAttribute('href')) continue;
      to.appendChild(next);
    }
  };

  const outRoot = out.documentElement;
  copy(root, outRoot, true);
  if (overflow) {
    return { ok: false, error: `SVG has more than ${STING_LIMITS.nodes} elements; simplify the artwork` };
  }
  outRoot.setAttribute('viewBox', viewBox);

  // A <use> whose target itself contains a <use> can multiply without bound.
  for (const use of Array.from(outRoot.getElementsByTagNameNS(SVG_NS, 'use'))) {
    const target = out.getElementById((use.getAttribute('href') ?? '').slice(1)) ?? null;
    const nested =
      target === null ||
      target.localName === 'use' ||
      target.getElementsByTagNameNS(SVG_NS, 'use').length > 0 ||
      target.contains(use);
    if (nested) {
      use.remove();
      removed.add('<use>');
    }
  }

  let shapes = 0;
  for (const shape of Array.from(outRoot.querySelectorAll(SHAPE_SELECTOR))) {
    if (!shape.closest('defs,clipPath,mask,symbol')) shapes++;
  }
  if (shapes === 0 && outRoot.querySelector('text,image,use') === null) {
    return { ok: false, error: 'nothing drawable is left after sanitising' };
  }
  const svg = new XMLSerializer().serializeToString(outRoot);
  if (svg.length > STING_LIMITS.svgBytes * 2) return { ok: false, error: 'SVG is too large after sanitising' };
  return { ok: true, svg, removed: [...removed].sort(), shapes };
}

/**
 * Parse sanitised markup into an element owned by this document. Runs the
 * sanitiser again, so markup from storage or another window is never trusted.
 * Returns null when it does not survive.
 */
export function svgElementFrom(markup: string): SVGSVGElement | null {
  const result = sanitizeSvg(markup);
  if (!result.ok) return null;
  try {
    const parsed = new DOMParser().parseFromString(result.svg, 'image/svg+xml');
    const root = parsed.documentElement;
    if (root.namespaceURI !== SVG_NS || root.localName !== 'svg') return null;
    return document.importNode(root, true) as unknown as SVGSVGElement;
  } catch {
    return null;
  }
}
