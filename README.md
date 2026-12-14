# Yoink

Turn a live website into a runnable Next.js project, plus the evidence an AI coding agent needs to finish the job.

> **Status: v0.1.0, developer preview.** Expect rough edges.

```
URL → capture → profile → reconstruct → verify → handoff (ZIP)
```

## What you get

- A Next.js (App Router, TypeScript) project rebuilt from the rendered DOM and CSS
- Mirrored images, fonts, video and 3D models in `public/assets/`
- `yoink/`: reference screenshots, computed styles, motion and interaction data, readable JS bundles, extracted GLSL shaders
- `AGENTS.md`: the brief for your coding agent, including detected libraries and what was **not** captured
- A visual similarity report comparing the rebuild with the capture-time screenshots
- All of it packaged as a ZIP

## Requirements

- [Bun](https://bun.sh) 1.3 or newer
- [Node.js](https://nodejs.org) 20 or newer (builds the generated project)
- Tested on Linux only

## Install

Download `yoink-0.1.0.tgz` from the [latest release](../../releases/latest), then:

```bash
bun add -g ./yoink-0.1.0.tgz
yoink setup   # downloads Chromium, once
```

If `yoink` is not found, add Bun's global bin directory (`~/.bun/bin`) to your `PATH`.
On Linux, if Chromium fails to start, install its system libraries with `npx playwright install-deps chromium`.

## Use

```bash
yoink clone https://example.com --output ./example
```

| Option | Effect |
|---|---|
| `-v, --viewports <list>` | `desktop,tablet,mobile` (default) or `WIDTHxHEIGHT` |
| `--skip-verify` | Skip the build and visual comparison |
| `--skip-zip` | Do not create the ZIP |
| `--capture-only` | Stop after capture |
| `--delay <ms>` | Wait longer after page load |

Then run the result, or give `example.zip` to your coding agent and point it at `AGENTS.md`:

```bash
cd example && npm install && npm run dev   # http://localhost:3739
```

Other commands: `yoink verify <dir>` and `yoink inspect <dir>`.

## Known limits

- One page per run; no crawling
- Only the first-load state is captured: nothing revealed by scrolling, hovering or pointer movement
- Canvas and WebGL scenes are **not** reconstructed. You get the bundles, shaders and models for an agent to rebuild them
- Asset paths that JavaScript builds at runtime may be missed (they are listed in `yoink/not-captured.md`)
- Shadow DOM content is not captured
- Tablet and mobile similarity can be noticeably lower than desktop on some sites
- Similarity is measured against screenshots taken at capture time, not the live site

## Responsible use

Only reconstruct sites you own or have permission to reproduce. Text, images, fonts, code and
designs belong to their owners; this tool grants you no rights to them. You are responsible for
how you use the output. Captured files come from a third party, so treat them as untrusted.

## Develop

```bash
bun install
bun run dev clone https://example.com --output ./out
bun test
bun run typecheck
```

## License

[MIT](LICENSE). The license covers Yoink itself, not the content of sites you capture.
