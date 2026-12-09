import type { DefaultTreeAdapterMap } from "parse5";
import { elementToJsx, type AssetUrlMap } from "./html-to-jsx";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];

export interface GeneratedComponent {
  name: string;
  fileName: string;
  source: string;
}

const SKIP_TAGS = new Set(["script", "noscript", "style", "template"]);

function isElement(node: Node): node is Element {
  return "tagName" in node;
}

function getAttr(el: Element, name: string): string | undefined {
  return el.attrs.find((a) => a.name.toLowerCase() === name)?.value;
}

function toPascalCase(text: string): string {
  return text
    .replace(/[^a-zA-Z0-9\s_-]/g, " ")
    .split(/[\s_-]+/)
    .filter(Boolean)
    .slice(0, 3)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join("");
}

function findFirstHeadingText(el: Element, maxDepth = 4): string {
  if (maxDepth < 0) return "";
  const tag = el.tagName.toLowerCase();
  if (tag === "h1" || tag === "h2" || tag === "h3") {
    const collect = (node: Node): string => {
      if (node.nodeName === "#text") return (node as DefaultTreeAdapterMap["textNode"]).value;
      if (isElement(node)) return node.childNodes.map(collect).join(" ");
      return "";
    };
    return collect(el).replace(/\s+/g, " ").trim();
  }
  for (const child of el.childNodes) {
    if (isElement(child)) {
      const found = findFirstHeadingText(child, maxDepth - 1);
      if (found) return found;
    }
  }
  return "";
}

function deriveComponentName(el: Element, index: number, usedNames: Set<string>): string {
  const tag = el.tagName.toLowerCase();
  let base = "";

  if (tag === "header") base = "Header";
  else if (tag === "nav") base = "Navigation";
  else if (tag === "footer") base = "Footer";
  else if (tag === "aside") base = "Sidebar";
  else {
    const id = getAttr(el, "id");
    const genericIds = new Set(["__next", "root", "app", "main"]);
    if (id && !genericIds.has(id.toLowerCase()) && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(id)) {
      base = toPascalCase(id);
    }
    if (!base) {
      const ariaLabel = getAttr(el, "aria-label");
      if (ariaLabel) base = toPascalCase(ariaLabel);
    }
    if (!base) {
      const heading = findFirstHeadingText(el);
      if (heading) base = toPascalCase(heading);
    }
  }

  if (!base) {
    base = `Section${index + 1}`;
  }

  // Ensure valid PascalCase TS identifier
  base = base.replace(/[^a-zA-Z0-9]/g, "");
  if (!/^[A-Z]/.test(base)) {
    base = `Section${base}`;
  }
  if (base.length > 32) {
    base = base.slice(0, 32);
  }

  let finalName = base;
  let suffix = 2;
  while (usedNames.has(finalName)) {
    finalName = `${base}${suffix++}`;
  }
  usedNames.add(finalName);
  return finalName;
}

const MAX_COMPONENT_JSX_CHARS = 40_000;

function countNodes(el: Element): number {
  let count = 1;
  for (const child of el.childNodes) {
    if (isElement(child)) count += countNodes(child);
  }
  return count;
}

function buildWrapperWithChildren(
  el: Element,
  baseUrl: string,
  assetMap: AssetUrlMap,
  childComponents: GeneratedComponent[],
  allComponents: GeneratedComponent[],
  usedNames: Set<string>,
  depth: number,
): string {
  const elementChildren = el.childNodes.filter(
    (n): n is Element => isElement(n) && !SKIP_TAGS.has(n.tagName.toLowerCase()),
  );

  // Render just the opening/closing tag of `el` by temporarily cloning `el` with empty children
  const shellEl: Element = { ...el, childNodes: [] };
  const shellJsx = elementToJsx(shellEl, baseUrl, assetMap, 4).trim();
  const selfClosingMatch = /^<([a-zA-Z0-9-]+)([\s\S]*)\/>$/.exec(shellJsx);
  if (!selfClosingMatch) {
    return elementToJsx(el, baseUrl, assetMap, 4);
  }
  const tagName = selfClosingMatch[1]!;
  const attrPart = selfClosingMatch[2]!.trimEnd();

  const childTags: string[] = [];
  for (let i = 0; i < elementChildren.length; i++) {
    const child = elementChildren[i]!;
    const childComp = buildComponentForElement(
      child,
      i,
      baseUrl,
      assetMap,
      allComponents,
      usedNames,
      depth + 1,
    );
    if (childComp) {
      childComponents.push(childComp);
      childTags.push(`      <${childComp.name} />`);
    }
  }

  return [
    `    <${tagName}${attrPart}>`,
    ...childTags,
    `    </${tagName}>`,
  ].join("\n");
}

function buildComponentForElement(
  el: Element,
  index: number,
  baseUrl: string,
  assetMap: AssetUrlMap,
  allComponents: GeneratedComponent[],
  usedNames: Set<string>,
  depth = 0,
): GeneratedComponent | null {
  const nodeCount = countNodes(el);
  const elementChildren = el.childNodes.filter(
    (n): n is Element => isElement(n) && !SKIP_TAGS.has(n.tagName.toLowerCase()),
  );

  const name = deriveComponentName(el, index, usedNames);

  // If the subtree is large and has multiple element children, split children into sub-components
  if (depth < 4 && nodeCount > 120 && elementChildren.length >= 2) {
    const childComponents: GeneratedComponent[] = [];
    const wrapperJsx = buildWrapperWithChildren(
      el,
      baseUrl,
      assetMap,
      childComponents,
      allComponents,
      usedNames,
      depth,
    );
    const imports = childComponents
      .map((c) => `import ${c.name} from "./${c.name}";`)
      .join("\n");
    const needsCssPropsImport = wrapperJsx.includes("as CSSProperties");
    const source = [
      ...(needsCssPropsImport ? [`import type { CSSProperties } from "react";`] : []),
      imports,
      ``,
      `export default function ${name}() {`,
      `  return (`,
      wrapperJsx,
      `  );`,
      `}`,
      "",
    ].join("\n");

    const comp: GeneratedComponent = { name, fileName: `${name}.tsx`, source };
    allComponents.push(comp);
    return comp;
  }

  const jsx = elementToJsx(el, baseUrl, assetMap, 4);
  if (!jsx.trim()) return null;

  // Also check character size in case a flat element has huge inline SVG/text
  if (depth < 4 && jsx.length > MAX_COMPONENT_JSX_CHARS && elementChildren.length >= 2) {
    const childComponents: GeneratedComponent[] = [];
    const wrapperJsx = buildWrapperWithChildren(
      el,
      baseUrl,
      assetMap,
      childComponents,
      allComponents,
      usedNames,
      depth,
    );
    const imports = childComponents
      .map((c) => `import ${c.name} from "./${c.name}";`)
      .join("\n");
    const needsCssPropsImport = wrapperJsx.includes("as CSSProperties");
    const source = [
      ...(needsCssPropsImport ? [`import type { CSSProperties } from "react";`] : []),
      imports,
      ``,
      `export default function ${name}() {`,
      `  return (`,
      wrapperJsx,
      `  );`,
      `}`,
      "",
    ].join("\n");

    const comp: GeneratedComponent = { name, fileName: `${name}.tsx`, source };
    allComponents.push(comp);
    return comp;
  }

  const needsCssPropsImport = jsx.includes("as CSSProperties");
  const source = [
    ...(needsCssPropsImport ? [`import type { CSSProperties } from "react";`, ``] : []),
    `export default function ${name}() {`,
    `  return (`,
    jsx,
    `  );`,
    `}`,
    "",
  ].join("\n");

  const comp: GeneratedComponent = { name, fileName: `${name}.tsx`, source };
  allComponents.push(comp);
  return comp;
}

/**
 * Extracts structural sections from <body> into clean, size-bounded React components.
 */
export function extractComponentsFromBody(
  body: Element,
  baseUrl: string,
  assetMap: AssetUrlMap,
): { components: GeneratedComponent[]; topLevelComponents: GeneratedComponent[]; wrappedInMain: boolean } {
  const getElementChildren = (el: Element) =>
    el.childNodes.filter(
      (n): n is Element => isElement(n) && !SKIP_TAGS.has(n.tagName.toLowerCase()),
    );

  let sectionElements: Element[] = getElementChildren(body);
  let wrappedInMain = false;

  for (let depth = 0; depth < 3 && sectionElements.length === 1; depth++) {
    const only = sectionElements[0]!;
    const tag = only.tagName.toLowerCase();
    if (tag !== "div" && tag !== "main" && tag !== "section") break;
    const inner = getElementChildren(only);
    if (inner.length <= 1 && depth < 2) {
      sectionElements = inner;
      if (tag === "main") wrappedInMain = true;
      continue;
    }
    if (inner.length > 1) {
      sectionElements = inner;
      if (tag === "main") wrappedInMain = true;
      break;
    }
  }

  const usedNames = new Set<string>();
  const allComponents: GeneratedComponent[] = [];
  const topLevelComponents: GeneratedComponent[] = [];

  sectionElements.forEach((el, idx) => {
    const comp = buildComponentForElement(
      el,
      idx,
      baseUrl,
      assetMap,
      allComponents,
      usedNames,
      0,
    );
    if (comp) {
      topLevelComponents.push(comp);
    }
  });

  return { components: allComponents, topLevelComponents, wrappedInMain };
}
