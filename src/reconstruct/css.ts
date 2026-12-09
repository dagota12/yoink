import { rewriteAssetUrl, type AssetUrlMap } from "./html-to-jsx";

export function buildGlobalsCss(): string {
  return [
    '@import "tailwindcss/theme.css";',
    '@import "tailwindcss/utilities.css";',
    '@source not "../yoink";',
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
