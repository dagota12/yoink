import { rewriteAssetUrl, type AssetUrlMap } from "./html-to-jsx";

const TAILWIND_THEME_NAMESPACES = [
  "--spacing", "--color-", "--font-", "--text-", "--radius-", "--shadow-", "--inset-shadow-",
  "--drop-shadow-", "--blur-", "--ease-", "--animate-", "--leading-", "--tracking-",
  "--container-", "--breakpoint-", "--perspective-", "--aspect-", "--default-",
];

/**
 * Custom properties the captured CSS reads via var() but never defines itself.
 * On the original site these resolve to their fallbacks; in the rebuilt project Tailwind's
 * theme.css would define them (e.g. `--spacing: 0.25rem`) and silently change the layout.
 */
export function findShadowedThemeVars(capturedCss: string): string[] {
  const used = new Set<string>();
  for (const m of capturedCss.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/var\(\s*(--[\w-]+)/g)) used.add(m[1]!);
  // Only definitions at the root scope shadow Tailwind's; a local `.x { --spacing: 2em }` does not
  // give every other element a value, and still wins over the :root reset below.
  const defined = new Set<string>();
  const ROOT_SELECTORS = new Set([":root", "html", "body", "*", ":host", "html, body"]);
  const withoutComments = capturedCss.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const rule of withoutComments.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = rule[1]!.split(",").map((x) => x.trim());
    if (!selectors.some((x) => ROOT_SELECTORS.has(x))) continue;
    for (const m of rule[2]!.matchAll(/(--[\w-]+)\s*:/g)) defined.add(m[1]!);
  }
  return [...used]
    .filter((v) => !defined.has(v))
    .filter((v) => TAILWIND_THEME_NAMESPACES.some((ns) => v === ns || (ns.endsWith("-") && v.startsWith(ns))))
    .sort();
}

export function buildGlobalsCss(capturedCss = ""): string {
  const shadowed = findShadowedThemeVars(capturedCss);
  return [
    '@import "tailwindcss/theme.css";',
    '@import "tailwindcss/utilities.css";',
    '@source not "../yoink";',
    ...(shadowed.length > 0
      ? [
          "",
          "/* Neutralize Tailwind theme variables that the captured site reads but never defines,",
          "   so its own var(--x, fallback) values apply as they did on the original site. */",
          `:root {\n${shadowed.map((v) => `  ${v}: initial;`).join("\n")}\n}`,
        ]
      : []),
    "",
  ].join("\n");
}

/**
 * Rewrites url(...) references in captured CSS to point to mirrored local assets.
 */
export function buildCapturedSiteCss(
  rawStylesheetsCss: string,
  baseUrl: string,
  assetMap: AssetUrlMap,
): string {
  const rewrittenCss = rawStylesheetsCss.replace(
    /url\(\s*(['"]?)([^'")]+)\1\s*\)/g,
    (_full, quote: string, rawUrl: string) => {
      const local = rewriteAssetUrl(rawUrl, baseUrl, assetMap);
      const q = quote || '"';
      return `url(${q}${local}${q})`;
    },
  );

  return [
    "/* Reconstructed stylesheets from captured website */",
    rewrittenCss,
    "",
  ].join("\n");
}
