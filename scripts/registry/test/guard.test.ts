import { describe, expect, test } from "bun:test";
import { assertLocalRegistry, LocalRegistryError } from "../src/guard.ts";

describe("assertLocalRegistry", () => {
  for (const url of [
    "http://127.0.0.1:4873",
    "http://127.0.0.1:4873/",
    "http://localhost:4873/",
    "http://[::1]:4873/",
  ]) {
    test(`accepts ${url}`, () => {
      expect(assertLocalRegistry(url).hostname).toBeTruthy();
    });
  }

  for (const url of [
    "https://registry.npmjs.org/",
    "http://127.0.0.1.evil.example/",
    "http://localhost@evil.example/",
    "http://evil.example/?h=127.0.0.1",
    "ftp://127.0.0.1:4873/",
    "http://10.0.0.1:4873/",
    "not a url",
    "",
  ]) {
    test(`refuses ${JSON.stringify(url)}`, () => {
      expect(() => assertLocalRegistry(url)).toThrow(LocalRegistryError);
    });
  }

  test("normalizes to a trailing slash", () => {
    expect(assertLocalRegistry("http://127.0.0.1:4873").href).toBe("http://127.0.0.1:4873/");
  });
});
