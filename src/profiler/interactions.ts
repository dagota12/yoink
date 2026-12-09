import type { Page } from "playwright";
import { SCHEMA_VERSION } from "../schemas/common";
import {
  InteractionsArtifactSchema,
  type ElementType,
  type InteractionRecord,
  type InteractionsArtifact,
} from "../schemas/profiler";

const UNSAFE_LABEL_REGEX =
  /\b(delete|remove|pay|checkout|purchase|buy|submit|logout|log out|sign out|send|unsubscribe|destroy|confirm order)\b/i;

interface CandidateInfo {
  index: number;
  selector: string;
  tagName: string;
  elementType: ElementType;
  label: string;
}

export interface InteractionProfilerOptions {
  maxInteractions?: number;
}

export async function discoverAndRecordInteractions(
  page: Page,
  sourceUrl: string,
  options: InteractionProfilerOptions = {},
): Promise<InteractionsArtifact> {
  const maxInteractions = options.maxInteractions ?? 20;
  const capturedAt = new Date().toISOString();

  // Guard against accidental form submissions or popups during safe exploration.
  await page.evaluate(() => {
    window.addEventListener(
      "submit",
      (e) => {
        e.preventDefault();
      },
      true,
    );
    window.open = () => null;
  });

  const candidates = await page.evaluate((limit) => {
    const query = [
      "button",
      '[role="button"]',
      '[role="tab"]',
      "[aria-expanded]",
      "[aria-haspopup]",
      "details > summary",
      'nav a[href="#"]',
      'nav button',
    ].join(", ");

    const nodes = Array.from(document.querySelectorAll(query));
    const found: Array<{
      index: number;
      selector: string;
      tagName: string;
      elementType: string;
      label: string;
    }> = [];

    let idx = 0;
    for (const el of nodes) {
      if (found.length >= limit) break;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;

      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none") continue;

      // Mark element for stable targeting during this session
      const marker = `yoink-ix-${++idx}`;
      el.setAttribute("data-yoink-ix", marker);

      const tag = el.tagName.toLowerCase();
      const role = (el.getAttribute("role") ?? "").toLowerCase();
      const hasPopup = el.hasAttribute("aria-haspopup");
      const inNav = Boolean(el.closest("nav"));

      let elementType = "button";
      if (role === "tab") elementType = "tab";
      else if (tag === "summary" || el.closest("details")) elementType = "accordion";
      else if (hasPopup || el.hasAttribute("aria-expanded")) {
        elementType = inNav ? "nav-menu" : "dropdown";
      } else if (inNav) {
        elementType = "nav-menu";
      }

      const label = (
        el.getAttribute("aria-label") ||
        el.textContent ||
        el.getAttribute("title") ||
        ""
      )
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80);

      const idAttr = el.id ? `#${el.id}` : "";
      const clsAttr =
        typeof el.className === "string" && el.className.trim()
          ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".")
          : "";

      found.push({
        index: idx,
        selector: `${tag}${idAttr}${clsAttr}`,
        tagName: tag,
        elementType,
        label,
      });
    }

    return found;
  }, maxInteractions * 2);

  const safeCandidates = candidates
    .filter((c) => !UNSAFE_LABEL_REGEX.test(c.label))
    .slice(0, maxInteractions);

  const interactions: InteractionRecord[] = [];
  const startUrl = page.url();

  const readState = async (markerAttr: string) => {
    return page.evaluate((marker) => {
      const el = document.querySelector(`[data-yoink-ix="${marker}"]`);
      if (!el) {
        return {
          ariaExpanded: null,
          ariaSelected: null,
          ariaHidden: null,
          open: null,
          className: "",
          visible: false,
          domNodeCount: document.querySelectorAll("*").length,
        };
      }
      const rect = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const detailsEl = el.closest("details");
      return {
        ariaExpanded: el.getAttribute("aria-expanded"),
        ariaSelected: el.getAttribute("aria-selected"),
        ariaHidden: el.getAttribute("aria-hidden"),
        open: detailsEl ? detailsEl.open : null,
        className: typeof el.className === "string" ? el.className : "",
        visible: rect.width > 0 && rect.height > 0 && cs.visibility !== "hidden",
        domNodeCount: document.querySelectorAll("*").length,
      };
    }, markerAttr);
  };

  for (let i = 0; i < safeCandidates.length; i++) {
    const c = safeCandidates[i] as CandidateInfo;
    const marker = `yoink-ix-${c.index}`;
    const id = `ix-${String(i + 1).padStart(3, "0")}`;

    const initialState = await readState(marker);
    let resultingState = initialState;
    let error: string | null = null;
    const domChanges: string[] = [];
    const visualChanges: string[] = [];

    try {
      const locator = page.locator(`[data-yoink-ix="${marker}"]`).first();
      await locator.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
      await locator.click({ timeout: 2000 });
      await page.waitForTimeout(180);

      // If click triggered navigation, return to captured page
      if (page.url() !== startUrl) {
        await page.goto(startUrl, { waitUntil: "domcontentloaded", timeout: 10000 }).catch(() => {});
        error = "Triggered navigation; restored original URL";
      } else {
        resultingState = await readState(marker);

        if (initialState.ariaExpanded !== resultingState.ariaExpanded) {
          domChanges.push(
            `aria-expanded: ${String(initialState.ariaExpanded)} -> ${String(resultingState.ariaExpanded)}`,
          );
        }
        if (initialState.ariaSelected !== resultingState.ariaSelected) {
          domChanges.push(
            `aria-selected: ${String(initialState.ariaSelected)} -> ${String(resultingState.ariaSelected)}`,
          );
        }
        if (initialState.open !== resultingState.open) {
          domChanges.push(`details.open: ${String(initialState.open)} -> ${String(resultingState.open)}`);
        }
        if (initialState.className !== resultingState.className) {
          domChanges.push("className changed");
        }
        const nodeDelta = resultingState.domNodeCount - initialState.domNodeCount;
        if (nodeDelta !== 0) {
          domChanges.push(`DOM node count delta: ${nodeDelta > 0 ? `+${nodeDelta}` : nodeDelta}`);
        }
        if (initialState.visible !== resultingState.visible) {
          visualChanges.push(
            `target visibility: ${initialState.visible} -> ${resultingState.visible}`,
          );
        }

        // Best-effort reset (Escape or toggle back) so modals/menus don't block next element
        if (resultingState.ariaExpanded === "true" || resultingState.open === true) {
          await page.keyboard.press("Escape").catch(() => {});
          await page.waitForTimeout(100);
        }
      }
    } catch (err) {
      error = err instanceof Error ? err.message.split("\n")[0] ?? "Interaction error" : String(err);
    }

    interactions.push({
      id,
      selector: c.selector,
      tagName: c.tagName,
      elementType: c.elementType,
      trigger: "click",
      label: c.label,
      initialState,
      resultingState,
      domChanges,
      visualChanges,
      timestamp: new Date().toISOString(),
      error,
    });
  }

  return InteractionsArtifactSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    capturedAt,
    sourceUrl,
    note: "Recorded via safe bounded exploration. Destructive or transactional controls are skipped.",
    interactions,
  });
}
