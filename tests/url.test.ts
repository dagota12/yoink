import { describe, expect, test } from "bun:test";
import { validateTargetUrl } from "../src/utils/url";

describe("validateTargetUrl", () => {
  test("accepts valid public https and http URLs", () => {
    expect(validateTargetUrl("https://example.com/path").toString()).toBe(
      "https://example.com/path",
    );
    expect(validateTargetUrl("http://example.org").toString()).toBe(
      "http://example.org/",
    );
  });

  test("rejects non-http protocols", () => {
    expect(() => validateTargetUrl("file:///etc/passwd")).toThrow();
    expect(() => validateTargetUrl("javascript:alert(1)")).toThrow();
  });

  test("blocks localhost and private IPs by default", () => {
    expect(() => validateTargetUrl("http://localhost:3000")).toThrow();
    expect(() => validateTargetUrl("http://127.0.0.1:8080")).toThrow();
    expect(() => validateTargetUrl("http://10.0.0.1")).toThrow();
    expect(() => validateTargetUrl("http://192.168.1.10")).toThrow();
    expect(() => validateTargetUrl("http://169.254.169.254/latest")).toThrow();
    expect(() => validateTargetUrl("http://[::1]:3000")).toThrow();
  });

  test("allows private network URLs when allowPrivateNetwork is true", () => {
    expect(
      validateTargetUrl("http://127.0.0.1:4321", { allowPrivateNetwork: true }).toString(),
    ).toBe("http://127.0.0.1:4321/");
  });
});
