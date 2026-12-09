# Yoink
## Product Requirements Document (PRD)

**Product:** Yoink  
**Category:** Website Reconstruction / Developer Tooling  
**Product Type:** Local-first CLI  
**Status:** Initial Draft — v0.1  
**Primary Output:** Runnable Next.js project packaged as ZIP  
**Primary Audience:** Developers, designers, independent creators, and AI coding-agent users.

---

# 1. Product Overview

## 1.1 Vision

Yoink is a local-first website reconstruction tool that transforms an existing website into a runnable, editable Next.js application.

Users provide a website URL. Yoink captures its rendered structure, styles, assets, responsive layouts, and observable runtime interactions, then reconstructs them into a Next.js App Router project.

The generated project also includes reference screenshots, interaction records, verification scripts, and structured documentation designed to help developers and AI coding agents understand and continue the reconstruction.

Yoink aims to eliminate the tedious initial reverse-engineering process involved in recreating existing websites.

## 1.2 Problem Statement

Recreating an existing website from scratch is a time-consuming process.

Developers and AI coding agents typically need to:

- Inspect the original website manually.
- Identify its layout, components, and styling.
- Download and organize visual assets.
- Understand responsive behavior.
- Identify interactive elements and their behavior.
- Reproduce animations and transitions.
- Compare the implementation against the original.
- Repeat the process until the result is sufficiently accurate.

Screenshots alone provide insufficient information about the underlying structure and behavior.

Likewise, downloading HTML does not produce a maintainable React application.

There is a gap between capturing a website and producing a structured, editable implementation that another developer or coding agent can continue working on.

Yoink addresses this gap through an automated capture, reconstruction, and verification pipeline.

## 1.3 Proposed Solution

Yoink provides a CLI-driven pipeline:

1. Accept a target website URL.
2. Launch a browser and capture the fully rendered website.
3. Collect HTML, computed styles, assets, fonts, and runtime behavior.
4. Generate a Next.js application from the collected evidence.
5. Run automated visual and interaction comparisons.
6. Package the generated application and reconstruction documentation.

The result is not necessarily a production-ready replacement for the original website. It is a high-fidelity, runnable reconstruction baseline intended for further development.

---

# 2. Product Goals

## 2.1 Primary Goals

- Reconstruct website layouts with high visual fidelity.
- Preserve the original website's visual assets and typography.
- Capture responsive behavior across multiple viewport sizes.
- Record observable interactions and animations.
- Generate valid, runnable Next.js applications.
- Make generated projects understandable and maintainable.
- Provide coding agents with structured evidence and instructions.
- Automate visual verification against the original website.
- Minimize manual intervention during the initial reconstruction.

## 2.2 Non-Goals

Yoink is not intended to:

- Copy private backend infrastructure or databases.
- Recover inaccessible server-side application logic.
- Automatically reproduce authentication systems or payment processing.
- Guarantee identical behavior for every third-party integration.
- Bypass website authentication, CAPTCHAs, paywalls, or access controls.
- Guarantee perfect reconstruction of every website.
- Replace developers or AI coding agents.
- Produce a complete production-ready application from a single URL without further work.

Backend-dependent behavior should be documented rather than fabricated.

---

# 3. Target Users

## 3.1 Primary Users

**Developers**

Developers who want to recreate, migrate, or use existing websites as implementation references.

**AI-assisted developers**

Developers who use coding agents and want to provide them with a structured reconstruction rather than asking them to recreate a website from screenshots.

**Designers and independent creators**

People who want to turn an existing website into a working implementation that they can customize.

## 3.2 Primary Use Case

A developer finds a website they want to recreate.

Instead of manually inspecting its HTML, styles, and interactions, they run:

`yoink clone https://example.com`

Yoink captures the website, generates a Next.js project, and packages the result.

The developer then opens the generated project in their preferred coding agent.

The agent reads the project's documentation, inspects the captured reference materials, and continues development.

---

# 4. User Experience

## 4.1 Core Workflow

1. User provides a target URL.
2. Yoink validates the URL and initializes a capture session.
3. A headless browser opens the target website.
4. Yoink waits for the page to reach an appropriate rendering state.
5. The capture engine collects the website's structure, styles, assets, and observable behavior.
6. Capture artifacts are saved locally.
7. The reconstruction engine generates a Next.js project.
8. Yoink starts the generated application.
9. The verification engine compares the generated application with the original capture.
10. Yoink generates a reconstruction report and agent handoff documentation.
11. The completed project is packaged into a ZIP archive.

## 4.2 CLI Interface

The CLI should be intuitive and support both simple and advanced workflows.

### Initial command proposal

**Clone a website**

`yoink clone https://example.com`

**Specify an output directory**

`yoink clone https://example.com --output ./my-clone`

**Specify viewport sizes**

`yoink clone https://example.com --viewports desktop,mobile,tablet`

**Skip verification**

`yoink clone https://example.com --skip-verify`

**Run verification separately**

`yoink verify ./my-clone`

**Inspect a previous capture**

`yoink inspect ./captures/example-com`

**Display version**

`yoink --version`

These commands represent the proposed interface and may change during implementation.

---

# 5. Functional Requirements

## 5.1 Stage 1 — Website Capture Engine

**Objective:** Collect a reliable representation of the target website after its client-side rendering has completed.

### FR-001: Browser Initialization

- Launch a headless Chromium browser.
- Navigate to the supplied URL.
- Support configurable navigation timeouts.
- Support configurable viewport dimensions.
- Record navigation failures and browser errors.
- Capture console errors and relevant failed network requests.

### FR-002: Page Hydration

The capture engine must account for client-side rendering and dynamic content.

It should:

- Wait for DOM readiness.
- Wait for appropriate network and rendering conditions.
- Allow configurable stabilization delays.
- Detect when significant DOM mutations have stopped.
- Wait for lazy-loaded content to become visible.
- Support automatic page scrolling to trigger deferred content loading.

The engine must not rely exclusively on `networkidle`, since applications with persistent network connections may never reach that state.

### FR-003: DOM Capture

Capture:

- Rendered HTML.
- Element hierarchy.
- Semantic HTML elements.
- Element attributes.
- IDs and classes.
- Relevant computed styles.
- Element bounding boxes.
- Text content.
- Form structures.
- Links and navigation targets.

The captured DOM should represent the rendered state rather than simply downloading the original HTML response.

### FR-004: CSS Capture

Capture relevant styling information, including:

- Computed CSS properties.
- Layout properties.
- Flexbox and Grid configuration.
- Typography.
- Colors and backgrounds.
- Borders and shadows.
- Positioning and spacing.
- Pseudo-element information where feasible.
- CSS variables and custom properties.
- Media query and responsive behavior evidence.

The system should preserve original stylesheets and associated resources when useful, while collecting computed styles as a fallback for inaccessible or dynamically generated styling.

### FR-005: Asset Extraction

Collect and mirror locally accessible assets.

Supported assets:

- Images: PNG, JPG, JPEG, WebP, AVIF, GIF.
- SVG graphics.
- Web fonts: WOFF, WOFF2, TTF, OTF.
- Video assets where accessible.
- Background images.
- Favicons and other relevant visual resources.

Requirements:

- Preserve useful filenames.
- Prevent filename collisions.
- Maintain an asset manifest.
- Record original asset URLs.
- Record local asset paths.
- Record MIME types and dimensions where applicable.
- Preserve asset references for generated code.

### FR-006: Screenshot Capture

Capture full-page and viewport screenshots.

Default viewport presets:

| Viewport | Dimensions |
|---|---|
| Desktop | 1440 × 900 |
| Tablet | 768 × 1024 |
| Mobile | 390 × 844 |

Users should be able to customize viewport sizes.

Store screenshots alongside capture metadata.

---

## 5.2 Stage 2 — Runtime Profiling

**Objective:** Observe and document website behavior that cannot be understood from static HTML alone.

### FR-007: Interaction Discovery

Identify common interactive elements:

- Buttons.
- Navigation menus.
- Dropdowns.
- Tabs.
- Accordions.
- Modals.
- Forms.
- Search interfaces.
- Sliders and carousels.
- Expandable sections.

### FR-008: Interaction Recording

Record observable interactions and their outcomes.

Each interaction record should include:

- Interaction identifier.
- Target element selector or stable element reference.
- Element type.
- Trigger type.
- Initial state.
- Resulting state.
- Relevant DOM changes.
- Relevant visual changes.
- Timestamp.
- Recording limitations or errors.

Support common triggers such as:

- Click.
- Hover.
- Focus.
- Keyboard input.
- Scrolling.
- Form input.

Interaction discovery should use safe, bounded exploration. The crawler must avoid submitting real transactions, sending messages, deleting data, or performing other irreversible actions.

### FR-009: Motion Recording

Capture observable animation information.

Where available, record:

- CSS transitions.
- CSS keyframe animations.
- Web Animations API information.
- Animation duration.
- Delay.
- Easing functions.
- Iteration count.
- Playback state.
- Relevant animated properties.

The engine should collect Web Animations API information through browser instrumentation.

It should also record scroll-triggered visual changes where feasible.

### FR-010: Interaction and Motion Artifacts

Generate structured artifacts:

- `interactions.json`
- `motion.json`
- `web-animations.json`

The format should be versioned and documented.

Recorded behavior must be distinguished from inferred behavior.

---

## 5.3 Stage 3 — Deterministic Reconstruction Engine

**Objective:** Convert capture artifacts into a valid Next.js application.

### FR-011: Next.js Project Generation

Generate a project using:

- Next.js App Router.
- TypeScript.
- React.
- CSS and supporting styling resources.

The generated project must include:

- `app/`
- `components/`
- `public/`
- `package.json`
- TypeScript configuration.
- Next.js configuration.
- Styling configuration where necessary.

The project must be independently runnable.

### FR-012: HTML-to-React Conversion

Convert captured HTML into valid React-compatible JSX.

Requirements:

- Convert HTML attributes into React equivalents.
- Handle inline styles.
- Handle void elements.
- Handle SVG markup.
- Preserve semantic elements.
- Handle form controls.
- Resolve local asset references.
- Avoid invalid JSX.
- Handle unsupported or problematic markup gracefully.

### FR-013: Component Generation

The reconstruction engine should identify reusable structural patterns and generate sensible component boundaries.

Examples:

- Header.
- Navigation.
- Hero section.
- Sidebar.
- Footer.
- Cards.
- Repeated content sections.

Component extraction should prioritize structural evidence and maintainability.

The engine should avoid excessive fragmentation into meaningless components.

### FR-014: Style Reconstruction

Reproduce the captured visual styling.

Requirements:

- Preserve typography.
- Preserve colors and backgrounds.
- Preserve spacing and dimensions.
- Preserve layout behavior.
- Preserve responsive styles.
- Preserve relevant pseudo-states.
- Preserve animations where supported.

Generated styles should be organized and maintainable rather than placed entirely into inline styles.

### FR-015: Asset Integration

- Copy captured assets into the generated project's public directory.
- Update asset references.
- Preserve font files and font-face declarations.
- Preserve SVGs.
- Avoid unnecessary asset duplication.

### FR-016: Interaction Scaffolding

Generate React-compatible scaffolding for supported common interactions.

Examples:

| Original behavior | Generated implementation |
|---|---|
| Dropdown | React state |
| Modal | React state |
| Accordion | React state |
| Tabs | React state |
| Carousel | React state |
| Navigation menu | React state and event handlers |

The engine should generate behavior only when it has sufficient evidence.

Complex or uncertain interactions should receive structured implementation notes for the coding agent.

### FR-017: Deterministic Output

Given identical capture artifacts, configuration, and generator version, reconstruction should produce identical output.

Requirements:

- Stable component ordering.
- Stable file naming.
- Consistent formatting.
- Stable asset references.
- No unnecessary generated randomness.
- Reproducible project structure.

AI-generated code must not be required for the foundational conversion process.

---

## 5.4 Stage 4 — Visual and Behavioral Verification

**Objective:** Measure how closely the generated application resembles the original.

### FR-018: Local Application Execution

- Install or resolve generated project dependencies.
- Start the generated Next.js application.
- Verify that it compiles successfully.
- Detect runtime errors.
- Confirm that the application can be accessed locally.

### FR-019: Screenshot Comparison

Capture the generated application using the same viewport dimensions as the original.

Compare:

- Layout.
- Element positioning.
- Dimensions.
- Typography.
- Colors.
- Images.
- Spacing.
- Overall visual appearance.

### FR-020: Visual Diff Generation

Generate:

- Original screenshot.
- Reconstructed screenshot.
- Pixel difference image.
- Overlay comparison.
- Difference statistics.

Provide a visual similarity metric as an approximation rather than an absolute measure of quality.

The verification process should support image registration and configurable comparison thresholds.

### FR-021: Behavioral Verification

Replay supported recorded interactions against the generated project.

Verify:

- Elements can be interacted with.
- Expected state changes occur.
- Menus and dialogs open and close.
- Tabs switch correctly.
- Accordions expand and collapse.
- Navigation behaves as expected.

### FR-022: Motion Verification

Where motion was captured and reconstructed, compare:

- Animation timing.
- Duration.
- Element position.
- Relevant visual states.
- Transition behavior.

Motion comparison should be introduced progressively because timing and rendering differences can make exact comparisons unreliable.

### FR-023: Verification Report

Generate a structured report containing:

- Build status.
- Runtime errors.
- Visual comparison results.
- Viewport-specific results.
- Interaction test results.
- Motion comparison results.
- Known differences.
- Unresolved reconstruction items.

---

## 5.5 Stage 5 — Agent Handoff and Packaging

**Objective:** Make the generated project easy for a coding agent to understand and continue developing.

### FR-024: Agent Documentation

Generate an `AGENTS.md` file containing:

- Product reconstruction context.
- Original website URL.
- Generated project structure.
- Important components.
- Styling architecture.
- Asset organization.
- Recorded interaction descriptions.
- Known implementation limitations.
- Verification instructions.
- Suggested development priorities.

### FR-025: Capture Documentation

Include a structured explanation of the captured website.

The coding agent should be able to understand:

- What was captured.
- Which viewports were tested.
- Which assets were extracted.
- Which interactions were observed.
- Which behaviors were reconstructed.
- Which behaviors remain incomplete.

### FR-026: Handoff Artifacts

The generated project should include:

- `AGENTS.md`
- `README.md`
- `yoink-manifest.json`
- Capture metadata.
- Asset manifest.
- Interaction records.
- Motion records.
- Reference screenshots.
- Verification report.
- Visual difference images.

### FR-027: ZIP Packaging

Package the generated project into a ZIP archive.

The archive should contain everything needed to run and understand the generated application.

Temporary browser files, caches, and unnecessary intermediate data should be excluded unless explicitly requested.

---

# 6. Proposed Project Structure

A generated project should follow a predictable structure.

```text
yoink-output/
│
├── app/
│   ├── layout.tsx
│   ├── page.tsx
│   └── globals.css
│
├── components/
│   ├── Header.tsx
│   ├── Navigation.tsx
│   ├── Hero.tsx
│   └── Footer.tsx
│
├── public/
│   └── assets/
│
├── yoink/
│   ├── capture/
│   │   ├── page.html
│   │   ├── assets.json
│   │   └── computed-styles.json
│   │
│   ├── interactions.json
│   ├── motion.json
│   ├── web-animations.json
│   │
│   ├── references/
│   │   ├── desktop.png
│   │   ├── tablet.png
│   │   └── mobile.png
│   │
│   └── reports/
│       ├── verification.json
│       └── visual-diff/
│
├── scripts/
│   ├── verify-visual.ts
│   └── verify-interactions.ts
│
├── AGENTS.md
├── README.md
├── yoink-manifest.json
├── package.json
├── tsconfig.json
└── next.config.ts
```

The exact generated structure may evolve, but capture evidence should remain clearly separated from application source code.

---

# 7. System Architecture

Yoink should use a modular architecture with independently testable pipeline stages.

## 7.1 Main Modules

**1. CLI Interface**

Responsible for:

- Argument parsing.
- Configuration.
- Command execution.
- Progress reporting.
- Error handling.

**2. Browser Capture Engine**

Responsible for:

- Browser lifecycle.
- Navigation.
- DOM capture.
- CSS extraction.
- Asset discovery.
- Screenshot generation.

**3. Runtime Profiler**

Responsible for:

- Interaction discovery.
- Event recording.
- Animation inspection.
- Runtime instrumentation.

**4. Capture Storage**

Responsible for:

- Artifact organization.
- Metadata.
- Asset indexing.
- Capture versioning.

**5. Reconstruction Engine**

Responsible for:

- HTML parsing.
- JSX conversion.
- Component generation.
- CSS reconstruction.
- Asset integration.
- Next.js scaffolding.

**6. Verification Engine**

Responsible for:

- Local application execution.
- Screenshot comparison.
- Interaction replay.
- Motion comparison.
- Report generation.

**7. Packaging Engine**

Responsible for:

- Documentation generation.
- Agent handoff.
- ZIP creation.
- Final output validation.

## 7.2 Pipeline

```text
             Target URL
                 |
                 v
          CLI / Configuration
                 |
                 v
          Browser Capture
                 |
          +------+------+
          |             |
          v             v
       DOM/CSS        Assets
          |             |
          +------+------+
                 |
                 v
          Runtime Profiler
                 |
                 v
          Capture Artifacts
                 |
                 v
        Reconstruction Engine
                 |
                 v
          Next.js Project
                 |
                 v
         Verification Engine
                 |
                 v
          Agent Handoff
                 |
                 v
             ZIP Archive
```

## 7.3 Architectural Principles

- Modular pipeline stages.
- Deterministic reconstruction.
- Versioned capture artifacts.
- Local-first processing.
- Reproducible builds.
- Clear separation between captured evidence and generated source.
- Graceful handling of unsupported website behavior.
- Extensibility for future reconstruction engines.

---

# 8. Non-Functional Requirements

## NFR-001: Performance

- Capture operations should execute asynchronously.
- Long-running operations should report progress.
- Browser resources should be released after execution.
- Assets should be downloaded concurrently with configurable limits.
- Large websites should not cause uncontrolled memory consumption.

## NFR-002: Reliability

- Failed capture stages should produce useful errors.
- Completed artifacts should be preserved when later stages fail.
- Pipeline stages should be independently rerunnable where possible.
- Interrupted jobs should not corrupt existing capture data.

## NFR-003: Maintainability

- Use TypeScript.
- Maintain clear module boundaries.
- Use structured logging.
- Validate configuration and artifact schemas.
- Provide unit and integration tests.

## NFR-004: Security

- Validate and normalize user-supplied URLs.
- Restrict browser access to local and private network resources by default.
- Prevent SSRF through navigation and asset requests.
- Apply download size limits.
- Sanitize generated files and content.
- Avoid executing captured website scripts in the generated application during build.
- Do not transmit captured website content to external AI services by default.

## NFR-005: Reproducibility

- Version capture schemas.
- Version reconstruction templates.
- Record generator version and configuration.
- Maintain stable output for equivalent inputs.

---

# 9. Technical Direction

The implementation should prioritize reliable browser automation and compatibility with the generated Next.js ecosystem.

| Area | Proposed technology |
|---|---|
| Language | TypeScript |
| Runtime | Node.js LTS initially |
| CLI | Commander |
| Validation | Zod |
| Browser automation | Playwright |
| HTML parsing | parse5 |
| DOM analysis | Browser DOM APIs |
| Image comparison | pixelmatch / Sharp |
| Project generation | Template-based generator |
| Generated framework | Next.js App Router |
| Testing | Vitest + Playwright |
| Packaging | ZIP archive library |

**Runtime consideration:** Bun can be evaluated for the CLI and development workflow, but Playwright browser compatibility should be validated before committing the entire execution pipeline to Bun.

The generated Next.js application should support the user's chosen package manager where practical.

---

# 10. MVP Scope

The first release should focus on producing a convincing visual reconstruction with enough structure and evidence for an AI coding agent to continue.

## 10.1 MVP Features

| Feature | Priority |
|---|---|
| URL input and validation | P0 |
| Headless browser capture | P0 |
| Rendered HTML extraction | P0 |
| CSS and computed style extraction | P0 |
| Image, SVG and font extraction | P0 |
| Desktop screenshot capture | P0 |
| Basic responsive capture | P0 |
| Next.js project generation | P0 |
| HTML-to-JSX conversion | P0 |
| Asset integration | P0 |
| Basic component extraction | P0 |
| Visual comparison | P0 |
| Agent documentation | P0 |
| ZIP packaging | P0 |
| Common interaction recording | P1 |
| Basic interaction reconstruction | P1 |
| Mobile/tablet verification | P1 |
| CSS animation recording | P1 |
| Web Animations API recording | P2 |
| Motion comparison | P2 |
| Multi-page website crawling | P2 |
| AI-assisted component refinement | P2 |

Priority definitions:

- P0: Required for the initial usable release.
- P1: Important follow-up capabilities.
- P2: Advanced capabilities and future development.

## 10.2 MVP Acceptance Criteria

The MVP is considered usable when:

1. A user can supply a valid publicly accessible website URL.
2. Yoink can capture the rendered page and its accessible assets.
3. The captured artifacts are stored locally.
4. Yoink can generate a valid Next.js App Router project.
5. The generated application installs and builds successfully.
6. The generated page visually resembles the original.
7. The generated application uses locally mirrored assets.
8. A visual comparison can be generated.
9. The output contains an `AGENTS.md` file with useful reconstruction context.
10. The complete project can be packaged into a ZIP archive.

Visual fidelity should be measured and reported, but the MVP should not enforce an arbitrary universal pixel-similarity threshold.

---

# 11. Limitations and Edge Cases

Yoink must explicitly account for the following:

**Dynamic content:** Content may change between capture and verification. Capture timestamps and environmental differences should be recorded.

**Authentication:** Authenticated websites may require user-provided browser state or manual intervention. Authentication should not be bypassed.

**Third-party resources:** Some assets may be inaccessible, protected, or blocked by CORS.

**Backend-dependent functionality:** Forms, payments, dashboards, and API-backed content may require original backend services. Yoink should document dependencies rather than inventing implementations.

**Canvas and WebGL:** Some visual content may not be recoverable as ordinary DOM and CSS. Screenshots can preserve its appearance, but not necessarily its underlying behavior.

**Anti-automation mechanisms:** Some websites may prevent automated browser access. Yoink should report the limitation rather than attempting to circumvent access controls.

**Complex animations:** Timing and rendering differences may prevent exact reproduction.

**Responsive behavior:** Capturing a limited number of viewports cannot guarantee accurate reconstruction at every screen size.

**Copyright and authorization:** Users are responsible for ensuring they have permission to reproduce and use the target website's content and assets.

---

# 12. Development Roadmap

## Phase 1 — Capture Foundation

- CLI initialization.
- Browser lifecycle management.
- URL navigation.
- DOM extraction.
- Computed CSS extraction.
- Asset collection.
- Screenshot capture.
- Capture artifact schema.

**Deliverable:** A reliable website capture package.

## Phase 2 — Reconstruction Engine

- HTML parsing.
- JSX conversion.
- CSS reconstruction.
- Asset mapping.
- Next.js project generation.
- Build validation.

**Deliverable:** A runnable Next.js reconstruction.

## Phase 3 — Verification

- Original versus generated screenshots.
- Pixel-diff generation.
- Overlay comparisons.
- Responsive verification.
- Build and runtime reporting.

**Deliverable:** Automated reconstruction verification.

## Phase 4 — Runtime Profiling

- Interactive element discovery.
- Safe interaction recording.
- State-change detection.
- Animation inspection.
- Structured interaction artifacts.

**Deliverable:** A runtime behavior reference package.

## Phase 5 — Agent Handoff

- AGENTS.md generation.
- Reconstruction documentation.
- Known-differences reporting.
- Verification scripts.
- ZIP packaging.

**Deliverable:** A complete agent-ready reconstruction package.

## Phase 6 — Advanced Capabilities

- Multi-page crawling.
- Advanced responsive analysis.
- More complex interaction reconstruction.
- Motion verification.
- Optional AI-assisted refinement.

**Deliverable:** A more comprehensive website reconstruction platform.

---

# 13. Success Metrics

Yoink should be evaluated using practical reconstruction outcomes.

| Metric | What it measures |
|---|---|
| Capture success rate | Percentage of supported sites successfully captured |
| Build success rate | Generated projects that build successfully |
| Visual similarity | Difference between original and reconstructed screenshots |
| Asset recovery rate | Percentage of discovered assets successfully mirrored |
| Interaction coverage | Percentage of identified interactions recorded and tested |
| Reconstruction time | Time from URL submission to generated project |
| Agent usability | Whether coding agents can understand and continue the project |

The most important success metric is:

**How much manual work does Yoink eliminate before a developer or coding agent can start making meaningful changes?**

---

# 14. Future Possibilities

These capabilities are outside the initial release but could expand the product significantly:

- Web dashboard for managing capture jobs.
- Multi-page website reconstruction.
- Multiple output frameworks.
- AI-assisted component identification.
- Agent-specific handoff formats.
- Automatic reconstruction refinement loops.
- Design token extraction.
- Component library generation.
- Historical capture comparison.
- Browser extension for capturing selected pages.
- Custom reconstruction templates.

---

# 15. Final Product Definition

Yoink is a local-first website reconstruction CLI that captures the rendered structure, visual appearance, assets, and observable behavior of existing websites and transforms them into runnable Next.js applications.

Its differentiator is not simply generating React code from HTML.

It combines website capture, deterministic reconstruction, visual verification, runtime evidence, and AI-agent-oriented documentation into one workflow.

The final output is a structured, editable project that developers and coding agents can use as a reliable starting point for recreating and extending existing websites.

**Product principle: Capture the evidence, reconstruct the interface, verify the result, and hand it off.**