import { describe, expect, test } from "bun:test";
import { MAX_SCROLL_STOPS, planScrollStops } from "../src/capture/scroll-stops";

describe("planScrollStops", () => {
  test("returns nothing for a page that fits the viewport", () => {
    expect(planScrollStops(900, 900)).toEqual([]);
    expect(planScrollStops(1000, 900)).toEqual([]);
  });

  test("one stop for a page about two screens tall, ending at the bottom", () => {
    expect(planScrollStops(1800, 900)).toEqual([900]);
  });

  test("caps the number of stops on very long pages", () => {
    const stops = planScrollStops(50_000, 900);
    expect(stops.length).toBe(MAX_SCROLL_STOPS);
    expect(stops[stops.length - 1]).toBe(50_000 - 900);
  });

  test("offsets are increasing and never zero", () => {
    const stops = planScrollStops(7000, 900);
    expect(stops.every((y) => y > 0)).toBe(true);
    expect([...stops].sort((a, b) => a - b)).toEqual(stops);
  });

  test("handles a zero-height viewport", () => {
    expect(planScrollStops(5000, 0)).toEqual([]);
  });
});
