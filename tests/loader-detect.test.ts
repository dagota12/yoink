import { describe, expect, test } from "bun:test";
import { isNearlyUniform } from "../src/capture/hydrate";

describe("isNearlyUniform", () => {
  test("flat colour is uniform", () => {
    expect(isNearlyUniform([0.5, 0.4, 0.6])).toBe(true);
  });
  test("a faint gradient like a loader screen is uniform", () => {
    expect(isNearlyUniform([3.1, 3.4, 3.8])).toBe(true);
  });
  test("real content is not uniform", () => {
    expect(isNearlyUniform([48, 51, 60])).toBe(false);
  });
  test("one busy channel is enough to say not uniform", () => {
    expect(isNearlyUniform([1, 1, 40])).toBe(false);
  });
  test("no channels is not uniform", () => {
    expect(isNearlyUniform([])).toBe(false);
  });
});
