# Yoink

**Clone a website without rebuilding it by hand.** Give Yoink a URL and you get a runnable Next.js copy of the page, plus everything your AI coding agent needs to finish it.

> **Status: v0.1.1, developer preview.** Expect rough edges.

## The problem

You found a site you want to rebuild. Now what?

- **By hand,** you dig through DevTools, copy styles, hunt down fonts and images, and measure spacing by eye.
- **With an AI agent,** you paste a URL or a screenshot and it guesses. Colors are close but wrong, images become placeholders, fonts get swapped, and you spend round after round saying "that's not what it looks like".

The agent can write the code. What it lacks is the real material from the site.

## What Yoink does about it

It opens the site in a real browser, collects that material, and builds a first version before you or your agent write a line.

| Instead of | You get |
|---|---|
| Recreating the layout from a screenshot | A Next.js project built from the rendered page and its CSS |
| Downloading assets one at a time | Images, fonts, video, audio and 3D models saved in the project |
| Eyeballing whether it matches | Reference screenshots and a visual similarity score |
| Guessing how things move | Recorded interactions and animation data, readable JS and shaders |
| Explaining the site to your agent | An `AGENTS.md` brief, including what was **not** captured |

## How it works

1. **Run Yoink** on the page you want.
2. **Check the result** by running the generated project.
3. **Hand it to your coding agent** to finish what a capture cannot, such as animations and interactive parts.

```bash
yoink clone https://example.com --output ./example
```

Then give `example.zip` to your agent with something like:

> Read AGENTS.md, run the project, compare it with the screenshots in yoink/references/, and fix the differences.

## What to expect

- **Mostly static pages** (landing pages, marketing sites) come out closest. In our tests, desktop similarity reached 99% or more on two such sites, while tablet and mobile on one of them were around 70%.
- **Heavily animated or 3D sites** are not copied by Yoink alone. You get the models, shaders and code, and your agent rebuilds the scene from them.
- **It is one page at a time,** and it is not a one-click perfect copy.

## Requirements

- [Bun](https://bun.sh) 1.3 or newer
- [Node.js](https://nodejs.org) 20 or newer (builds the generated project)
- Tested on Linux only

## Install

Download `yoink-0.1.1.tgz` from the [latest release](../../releases/latest), then:

```bash
bun add -g ./yoink-0.1.1.tgz
yoink setup   # downloads Chromium, once
```

If `yoink` is not found, add Bun's global bin directory (`~/.bun/bin`) to your `PATH`.
On Linux, if Chromium fails to start, install its system libraries with `npx playwright install-deps chromium`.

## Options

| Option | Effect |
|---|---|
| `-v, --viewports <list>` | `desktop,tablet,mobile` (default) or `WIDTHxHEIGHT` |
| `--skip-verify` | Skip the build and visual comparison |
| `--skip-zip` | Do not create the ZIP |
| `--capture-only` | Stop after capture |
| `--delay <ms>` | Wait longer after page load |

Run the generated project:

```bash
cd example && npm install && npm run dev   # http://localhost:3739
```

Other commands: `yoink verify <dir>` and `yoink inspect <dir>`.

## Known limits

- One page per run; no crawling
- DOM and styles are captured as first loaded. Below the fold you get a few desktop screenshots only; hover and pointer-driven states are not captured
- Sites driven by the mouse wheel, or with long intros, may only be captured at their first moments
- Canvas and WebGL scenes are **not** reconstructed. You get the bundles, shaders and models for an agent to rebuild them; the generated app does not run the captured scripts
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
