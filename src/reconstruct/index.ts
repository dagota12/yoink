import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AssetsManifestSchema, CaptureMetadataSchema } from "../schemas/capture";
import { extractComponentsFromBody, type GeneratedComponent } from "./components";
import { buildCapturedSiteCss, buildGlobalsCss } from "./css";
import { extractRootAttributes, findBodyElement, type AssetUrlMap } from "./html-to-jsx";

export interface ReconstructResult {
  components: GeneratedComponent[];
  outputDir: string;
}

export async function reconstructProject(outputDir: string): Promise<ReconstructResult> {
  const captureDir = join(outputDir, "yoink", "capture");

  const [html, rawCss, metadataRaw, assetsRaw] = await Promise.all([
    readFile(join(captureDir, "page.html"), "utf8"),
    readFile(join(captureDir, "stylesheets.css"), "utf8"),
    readFile(join(captureDir, "metadata.json"), "utf8"),
    readFile(join(captureDir, "assets.json"), "utf8"),
  ]);

  const metadata = CaptureMetadataSchema.parse(JSON.parse(metadataRaw));
  const assetsManifest = AssetsManifestSchema.parse(JSON.parse(assetsRaw));

  const assetMap: AssetUrlMap = {};
  for (const asset of assetsManifest.assets) {
    if (!asset.failed && asset.localPath) {
      assetMap[asset.originalUrl] = asset.localPath;
    }
  }

  const body = findBodyElement(html);
  if (!body) {
    throw new Error("Captured HTML does not contain a <body> element.");
  }

  const { components, topLevelComponents, wrappedInMain } = extractComponentsFromBody(
    body,
    metadata.finalUrl,
    assetMap,
  );

  const appDir = join(outputDir, "app");
  const componentsDir = join(outputDir, "components");
  await mkdir(appDir, { recursive: true });
  await mkdir(componentsDir, { recursive: true });

  // Write components
  for (const comp of components) {
    await writeFile(join(componentsDir, comp.fileName), comp.source, "utf8");
  }

  // Write app/globals.css (Tailwind only) and app/captured-site.css (site styles)
  await writeFile(join(appDir, "globals.css"), buildGlobalsCss(rawCss), "utf8");
  const capturedCss = buildCapturedSiteCss(rawCss, metadata.finalUrl, assetMap);
  await writeFile(join(appDir, "captured-site.css"), capturedCss, "utf8");

  // Write app/layout.tsx
  const rootAttrs = extractRootAttributes(html, metadata.finalUrl, assetMap);
  const htmlAttrStr = [`lang={${JSON.stringify(metadata.lang || "en")}}`, ...rootAttrs.html, "suppressHydrationWarning"].join(" ");
  const bodyAttrStr = [...rootAttrs.body, "suppressHydrationWarning"].join(" ");
  const layoutTsx = [
    `import type { Metadata } from "next";`,
    `import "./globals.css";`,
    `import "./captured-site.css";`,
    ``,
    `export const metadata: Metadata = {`,
    `  title: ${JSON.stringify(metadata.title || "Reconstructed Site")},`,
    `  description: ${JSON.stringify(`Reconstructed from ${metadata.sourceUrl} by Yoink`)},`,
    `};`,
    ``,
    `export default function RootLayout({`,
    `  children,`,
    `}: Readonly<{`,
    `  children: React.ReactNode;`,
    `}>) {`,
    `  return (`,
    `    <html ${htmlAttrStr}>`,
    `      <body ${bodyAttrStr}>{children}</body>`,
    `    </html>`,
    `  );`,
    `}`,
    ``,
  ].join("\n");
  await writeFile(join(appDir, "layout.tsx"), layoutTsx, "utf8");

  // Write app/page.tsx
  const imports = topLevelComponents
    .map((c) => `import ${c.name} from "@/components/${c.name}";`)
    .join("\n");
  const tags = topLevelComponents.map((c) => `      <${c.name} />`).join("\n");
  const pageBody = wrappedInMain
    ? `    <main>\n${tags}\n    </main>`
    : `    <>\n${tags}\n    </>`;

  const pageTsx = [
    imports,
    ``,
    `export default function HomePage() {`,
    `  return (`,
    pageBody,
    `  );`,
    `}`,
    ``,
  ].join("\n");
  await writeFile(join(appDir, "page.tsx"), pageTsx, "utf8");

  // Write Next.js config files
  const slugName =
    new URL(metadata.sourceUrl).hostname.replace(/[^a-z0-9-]/gi, "-").toLowerCase() ||
    "yoink-site";

  const pkgJson = {
    name: slugName,
    version: "0.1.0",
    private: true,
    scripts: {
      dev: "next dev -p 3739",
      build: "next build",
      start: "next start -p 3739",
      check: "node scripts/check.mjs",
    },
    dependencies: {
      next: "^15.3.0",
      react: "^19.0.0",
      "react-dom": "^19.0.0",
    },
    devDependencies: {
      "@tailwindcss/postcss": "^4.0.0",
      "@types/node": "^22.0.0",
      "@types/react": "^19.0.0",
      "@types/react-dom": "^19.0.0",
      pixelmatch: "^7.1.0",
      playwright: "^1.51.1",
      pngjs: "^7.0.0",
      tailwindcss: "^4.0.0",
      typescript: "^5.8.0",
    },
  };
  await writeFile(
    join(outputDir, "package.json"),
    JSON.stringify(pkgJson, null, 2) + "\n",
    "utf8",
  );

  const tsconfig = {
    compilerOptions: {
      target: "ES2017",
      lib: ["dom", "dom.iterable", "esnext"],
      allowJs: true,
      skipLibCheck: true,
      strict: true,
      noEmit: true,
      esModuleInterop: true,
      module: "esnext",
      moduleResolution: "bundler",
      resolveJsonModule: true,
      isolatedModules: true,
      jsx: "preserve",
      incremental: true,
      plugins: [{ name: "next" }],
      paths: { "@/*": ["./*"] },
    },
    include: ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
    exclude: ["node_modules", "yoink"],
  };
  await writeFile(
    join(outputDir, "tsconfig.json"),
    JSON.stringify(tsconfig, null, 2) + "\n",
    "utf8",
  );

  await writeFile(
    join(outputDir, "postcss.config.mjs"),
    `const config = {\n  plugins: {\n    "@tailwindcss/postcss": {},\n  },\n};\nexport default config;\n`,
    "utf8",
  );

  await writeFile(
    join(outputDir, "next.config.ts"),
    `import type { NextConfig } from "next";\n\nconst nextConfig: NextConfig = {\n  images: { unoptimized: true },\n  outputFileTracingRoot: process.cwd(),\n  // Captured markup carries arbitrary attributes (e.g. size/color on <svg>) that React's types reject.\n  typescript: { ignoreBuildErrors: true },\n};\n\nexport default nextConfig;\n`,
    "utf8",
  );

  const typesDir = join(outputDir, "types");
  await mkdir(typesDir, { recursive: true });
  await writeFile(
    join(typesDir, "custom-elements.d.ts"),
    `import type { DetailedHTMLProps, HTMLAttributes } from "react";\n\ndeclare module "react" {\n  namespace JSX {\n    interface IntrinsicElements {\n      [elemName: \`\${string}-\${string}\`]: DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement>;\n    }\n  }\n}\n`,
    "utf8",
  );

  return { components, outputDir };
}
