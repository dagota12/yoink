import { parse, type DefaultTreeAdapterMap } from "parse5";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];
type TextNode = DefaultTreeAdapterMap["textNode"];

const VOID_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const SVG_TAG_MAP: Record<string, string> = {
  clippath: "clipPath",
  lineargradient: "linearGradient",
  radialgradient: "radialGradient",
  textpath: "textPath",
  foreignobject: "foreignObject",
  fegaussianblur: "feGaussianBlur",
  feblend: "feBlend",
  fecolormatrix: "feColorMatrix",
  fecomposite: "feComposite",
  feflood: "feFlood",
  feoffset: "feOffset",
  femerge: "feMerge",
  femergenode: "feMergeNode",
  fedropshadow: "feDropShadow",
  fefuncr: "feFuncR",
  fefuncg: "feFuncG",
  fefuncb: "feFuncB",
  fefunca: "feFuncA",
  animatetransform: "animateTransform",
  animatemotion: "animateMotion",
};

const NUMERIC_ATTRS = new Set([
  "tabIndex",
  "colSpan",
  "rowSpan",
  "maxLength",
  "minLength",
  "cols",
  "rows",
  "size",
  "start",
  "span",
]);

const UNSUPPORTED_HTML_ATTRS = new Set(["command", "commandfor"]);

const SKIP_ELEMENTS = new Set([
  "script",
  "noscript",
  "style",
  "next-route-announcer",
  "nextjs-portal",
]);

const ATTR_MAP: Record<string, string> = {
  class: "className",
  for: "htmlFor",
  tabindex: "tabIndex",
  readonly: "readOnly",
  maxlength: "maxLength",
  minlength: "minLength",
  colspan: "colSpan",
  rowspan: "rowSpan",
  srcset: "srcSet",
  srcdoc: "srcDoc",
  usemap: "useMap",
  crossorigin: "crossOrigin",
  autocomplete: "autoComplete",
  autofocus: "autoFocus",
  autocapitalize: "autoCapitalize",
  novalidate: "noValidate",
  enctype: "encType",
  formaction: "formAction",
  contenteditable: "contentEditable",
  spellcheck: "spellCheck",
  playsinline: "playsInline",
  allowfullscreen: "allowFullScreen",
  frameborder: "frameBorder",
  fetchpriority: "fetchPriority",
  referrerpolicy: "referrerPolicy",
  enterkeyhint: "enterKeyHint",
  inputmode: "inputMode",
  charset: "charSet",
  datetime: "dateTime",
  "http-equiv": "httpEquiv",
  accesskey: "accessKey",
  // SVG attributes
  viewbox: "viewBox",
  preserveaspectratio: "preserveAspectRatio",
  gradientunits: "gradientUnits",
  gradienttransform: "gradientTransform",
  spreadmethod: "spreadMethod",
  patternunits: "patternUnits",
  patterncontentunits: "patternContentUnits",
  patterntransform: "patternTransform",
  clippathunits: "clipPathUnits",
  maskunits: "maskUnits",
  maskcontentunits: "maskContentUnits",
  stddeviation: "stdDeviation",
  numoctaves: "numOctaves",
  basefrequency: "baseFrequency",
  surfacescale: "surfaceScale",
  specularconstant: "specularConstant",
  specularexponent: "specularExponent",
  pointsatx: "pointsAtX",
  pointsaty: "pointsAtY",
  pointsatz: "pointsAtZ",
  xchannelselector: "xChannelSelector",
  ychannelselector: "yChannelSelector",
  edgeMode: "edgeMode",
  edgemode: "edgeMode",
  "stroke-width": "strokeWidth",
  "stroke-linecap": "strokeLinecap",
  "stroke-linejoin": "strokeLinejoin",
  "stroke-dasharray": "strokeDasharray",
  "stroke-dashoffset": "strokeDashoffset",
  "stroke-miterlimit": "strokeMiterlimit",
  "stroke-opacity": "strokeOpacity",
  "fill-rule": "fillRule",
  "fill-opacity": "fillOpacity",
  "clip-rule": "clipRule",
  "clip-path": "clipPath",
  "stop-color": "stopColor",
  "stop-opacity": "stopOpacity",
  "flood-color": "floodColor",
  "flood-opacity": "floodOpacity",
  "lighting-color": "lightingColor",
  "color-interpolation": "colorInterpolation",
  "color-interpolation-filters": "colorInterpolationFilters",
  "dominant-baseline": "dominantBaseline",
  "alignment-baseline": "alignmentBaseline",
  "baseline-shift": "baselineShift",
  "text-anchor": "textAnchor",
  "text-decoration": "textDecoration",
  "text-rendering": "textRendering",
  "shape-rendering": "shapeRendering",
  "image-rendering": "imageRendering",
  "pointer-events": "pointerEvents",
  "vector-effect": "vectorEffect",
  "marker-start": "markerStart",
  "marker-mid": "markerMid",
  "marker-end": "markerEnd",
  "font-size": "fontSize",
  "font-family": "fontFamily",
  "font-weight": "fontWeight",
  "font-style": "fontStyle",
  "letter-spacing": "letterSpacing",
  "word-spacing": "wordSpacing",
  "writing-mode": "writingMode",
  "unicode-bidi": "unicodeBidi",
  "xlink:href": "xlinkHref",
  "xmlns:xlink": "xmlnsXlink",
};

const BOOLEAN_ATTRS = new Set([
  "disabled",
  "checked",
  "selected",
  "required",
  "readOnly",
  "multiple",
  "hidden",
  "autoFocus",
  "noValidate",
  "playsInline",
  "allowFullScreen",
  "open",
  "controls",
  "loop",
  "muted",
  "autoPlay",
]);

export interface AssetUrlMap {
  [originalUrl: string]: string;
}

export function rewriteAssetUrl(raw: string, baseUrl: string, assetMap: AssetUrlMap): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith("data:") || trimmed.startsWith("blob:") || trimmed.startsWith("#")) {
    return trimmed;
  }
  if (assetMap[trimmed]) return assetMap[trimmed]!;
  try {
    const resolved = new URL(trimmed, baseUrl).toString();
    if (assetMap[resolved]) return assetMap[resolved]!;
  } catch {
    // Ignore malformed URL
  }
  return trimmed;
}

function rewriteSrcset(raw: string, baseUrl: string, assetMap: AssetUrlMap): string {
  return raw
    .split(",")
    .map((part) => {
      const pieces = part.trim().split(/\s+/);
      if (!pieces[0]) return part;
      const rewritten = rewriteAssetUrl(pieces[0], baseUrl, assetMap);
      return [rewritten, ...pieces.slice(1)].join(" ");
    })
    .join(", ");
}

function cssPropToCamel(prop: string): string {
  if (prop.startsWith("--")) return prop;
  return prop.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
}

export function styleStringToJsxObject(styleStr: string): string {
  const entries: string[] = [];
  let hasCustomProp = false;
  for (const decl of styleStr.split(";")) {
    const colonIdx = decl.indexOf(":");
    if (colonIdx === -1) continue;
    const rawProp = decl.slice(0, colonIdx).trim();
    const rawVal = decl.slice(colonIdx + 1).trim();
    if (!rawProp || !rawVal) continue;
    if (rawProp.startsWith("--")) hasCustomProp = true;
    const key = cssPropToCamel(rawProp);
    entries.push(`${JSON.stringify(key)}: ${JSON.stringify(rawVal)}`);
  }
  if (entries.length === 0) return "{  }";
  const obj = `{ ${entries.join(", ")} }`;
  return hasCustomProp ? `${obj} as CSSProperties` : obj;
}

const INLINE_TAGS = new Set([
  "a", "abbr", "b", "bdi", "bdo", "button", "cite", "code", "data", "dfn", "em", "i", "img",
  "input", "kbd", "label", "mark", "q", "s", "samp", "select", "small", "span", "strong",
  "sub", "sup", "svg", "time", "u", "var", "br", "wbr",
]);

/** True for a text node with content, or an element that normally flows inline. */
function isInlineish(node: Node): boolean {
  if (isTextNode(node)) return node.value.trim().length > 0;
  return isElement(node) && INLINE_TAGS.has(node.tagName.toLowerCase());
}

function escapeJsxText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\{/g, "&#123;")
    .replace(/\}/g, "&#125;");
}

function isElement(node: Node): node is Element {
  return "tagName" in node;
}

function isTextNode(node: Node): node is TextNode {
  return node.nodeName === "#text";
}

function isValidAttrName(name: string): boolean {
  return /^[a-zA-Z_:][a-zA-Z0-9_.:-]*$/.test(name);
}

function elementAttrsToJsx(
  el: Element,
  tag: string,
  baseUrl: string,
  assetMap: AssetUrlMap,
): string[] {
  const attrs: string[] = [];

  for (const attr of el.attrs) {
    const rawName = attr.name.toLowerCase();
    // Strip inline event handlers (onclick, onload, etc.) for React safety
    if (rawName.startsWith("on") || UNSUPPORTED_HTML_ATTRS.has(rawName)) continue;

    const jsxName = ATTR_MAP[rawName] ?? (isValidAttrName(attr.name) ? attr.name : null);
    if (!jsxName) continue;

    if (rawName === "style") {
      const obj = styleStringToJsxObject(attr.value);
      if (obj !== "{  }") {
        attrs.push(`style={${obj}}`);
      }
      continue;
    }

    if (BOOLEAN_ATTRS.has(jsxName)) {
      if (attr.value === "" || attr.value.toLowerCase() === "true" || attr.value.toLowerCase() === rawName) {
        attrs.push(jsxName);
      }
      continue;
    }

    if (NUMERIC_ATTRS.has(jsxName)) {
      const num = Number(attr.value);
      if (Number.isFinite(num) && attr.value.trim() !== "") {
        attrs.push(`${jsxName}={${num}}`);
      }
      continue;
    }

    let val = attr.value;
    if (rawName === "src" || rawName === "poster") {
      val = rewriteAssetUrl(val, baseUrl, assetMap);
    } else if (rawName === "srcset") {
      val = rewriteSrcset(val, baseUrl, assetMap);
    } else if (rawName === "value" && (tag === "input" || tag === "textarea")) {
      attrs.push(`defaultValue={${JSON.stringify(val)}}`);
      continue;
    }

    attrs.push(`${jsxName}={${JSON.stringify(val)}}`);
  }

  return attrs;
}

/** JSX attribute strings for the captured <html> and <body> elements (used by app/layout.tsx). */
export function extractRootAttributes(
  html: string,
  baseUrl: string,
  assetMap: AssetUrlMap,
): { html: string[]; body: string[] } {
  const doc = parse(html);
  const result = { html: [] as string[], body: [] as string[] };
  const stack: Node[] = [...doc.childNodes];
  while (stack.length > 0) {
    const node = stack.shift()!;
    if (!isElement(node)) continue;
    const t = node.tagName.toLowerCase();
    if (t === "html") {
      // lang is emitted separately from capture metadata.
      const clone = { ...node, attrs: node.attrs.filter((a) => a.name.toLowerCase() !== "lang") };
      result.html = elementAttrsToJsx(clone, t, baseUrl, assetMap);
      stack.push(...node.childNodes);
    } else if (t === "body") {
      result.body = elementAttrsToJsx(node, t, baseUrl, assetMap);
      break;
    }
  }
  return result;
}

export function elementToJsx(
  el: Element,
  baseUrl: string,
  assetMap: AssetUrlMap,
  indent = 2,
): string {
  const rawTag = el.tagName.toLowerCase();
  if (SKIP_ELEMENTS.has(rawTag)) return "";
  const tag = SVG_TAG_MAP[rawTag] ?? rawTag;

  const pad = " ".repeat(indent);
  const attrs = elementAttrsToJsx(el, tag, baseUrl, assetMap);

  const attrStr = attrs.length > 0 ? " " + attrs.join(" ") : "";

  if (VOID_ELEMENTS.has(tag)) {
    return `${pad}<${tag}${attrStr} />`;
  }

  const childLines: string[] = [];
  const kids = el.childNodes;
  const spacePad = " ".repeat(indent + 2);
  // JSX trims whitespace at line edges, but in HTML a space between inline siblings is visible
  // ("Where</span> <span>your" must not become "Whereyour"). Re-emit it explicitly.
  for (let i = 0; i < kids.length; i++) {
    const child = kids[i]!;
    if (isTextNode(child)) {
      const value = child.value;
      const prev = kids[i - 1];
      const next = kids[i + 1];
      if (value.trim().length > 0) {
        if (prev && /^\s/.test(value)) childLines.push(`${spacePad}{" "}`);
        childLines.push(`${spacePad}${escapeJsxText(value)}`);
        if (next && /\s$/.test(value)) childLines.push(`${spacePad}{" "}`);
      } else if (prev && next && isInlineish(prev) && isInlineish(next)) {
        childLines.push(`${spacePad}{" "}`);
      }
    } else if (isElement(child)) {
      const rendered = elementToJsx(child, baseUrl, assetMap, indent + 2);
      if (rendered) childLines.push(rendered);
    }
  }

  if (childLines.length === 0) {
    return `${pad}<${tag}${attrStr} />`;
  }

  return `${pad}<${tag}${attrStr}>\n${childLines.join("\n")}\n${pad}</${tag}>`;
}

export function findBodyElement(html: string): Element | null {
  const doc = parse(html);
  const stack: Node[] = [...doc.childNodes];
  while (stack.length > 0) {
    const node = stack.shift()!;
    if (isElement(node)) {
      if (node.tagName.toLowerCase() === "body") return node;
      stack.push(...node.childNodes);
    }
  }
  return null;
}
