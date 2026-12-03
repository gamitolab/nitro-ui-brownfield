import { describe, expect, test } from "bun:test";
import { assertPublishable, LocalSetError, matchesLocal, validateLocalEntry } from "../src/localset.ts";
import { UsageError } from "../src/pack.ts";

describe("local set entries", () => {
  for (const ok of ["my-lib", "@scope/x", "@scope/*", "@scope/ui-*", "my-prefix-*"]) {
    test(`accepts ${ok}`, () => expect(() => validateLocalEntry(ok)).not.toThrow());
  }
  for (const bad of ["*", "**", "@*/*", "a*b", "p2-{a,b}", "p2-?x", "@scope", "", "Bad Name"]) {
    test(`refuses ${JSON.stringify(bad)}`, () => expect(() => validateLocalEntry(bad)).toThrow(UsageError));
  }

  test("matches exact names and prefix patterns like Verdaccio's glob", () => {
    const set = ["my-lib", "@scope/*", "pre-*"];
    expect(matchesLocal("my-lib", set)).toBe(true);
    expect(matchesLocal("my-lib-2", set)).toBe(false);
    expect(matchesLocal("@scope/anything", set)).toBe(true);
    expect(matchesLocal("@scopex/anything", set)).toBe(false);
    expect(matchesLocal("pre-a", set)).toBe(true);
    expect(matchesLocal("@other/pre-a", set)).toBe(false);
  });

  test("a proxying registry refuses names outside its set; an offline one accepts any", () => {
    const proxying = { port: 1, proxy: true, local: ["@scope/*"] };
    expect(() => assertPublishable(["@scope/a", "leak"], proxying, "/h")).toThrow(LocalSetError);
    expect(() => assertPublishable(["@scope/a"], proxying, "/h")).not.toThrow();
    expect(() => assertPublishable(["leak"], { ...proxying, proxy: false }, "/h")).not.toThrow();
  });
});
