import type { Command } from "./types/command.js";
import { afterEach, describe, expect, it } from "vitest";
import { canonicalFromCli, canonicalFromObject, hasFileInput } from "./input.js";
import { optionTable, tokenize } from "./argv.js";
import * as coerce from "./coerce.js";

const command: Command = {
  id: "case.list",
  pattern: ["case", "list", ":project", ":ids..."],
  summary: "",
  arguments: { ids: { coerce: coerce.integer({ min: 1 }) } },
  options: [
    { name: "--limit", value: "N", description: "", coerce: coerce.integer({ min: 1 }), default: 20 },
    { name: "--tag", value: "TAG", description: "", repeatable: true },
    { name: "--url", value: "URL", description: "", env: "TEST_URL" },
    { name: "--dry-run", description: "" },
    { name: "--status", value: "S", description: "", coerce: coerce.oneOf(["open", "done"]) },
  ],
  run: () => {},
};

afterEach(() => { delete process.env["TEST_URL"]; });

/** A flag that is on unless it is turned off, which only an absent key can say. */
const toggle: Command = {
  id: "case.check",
  pattern: ["case", "check"],
  summary: "",
  options: [{ name: "--update-check", description: "", negatable: true }],
  run: () => {},
};

describe("the canonical input", () => {
  it("coerces slots, collects what is repeatable, and applies defaults", async () => {
    const input = await canonicalFromCli(command, {
      slots: { project: "brb", ids: ["3", "4"] },
      options: { "--tag": ["a", "b"] },
    });
    expect(input).toEqual({ project: "brb", ids: [3, 4], limit: 20, tag: ["a", "b"] });
  });

  it("names a field the way an object would: --dry-run becomes dryRun", async () => {
    const input = await canonicalFromCli(command, {
      slots: { project: "brb", ids: ["1"] },
      options: { "--dry-run": true },
    });
    expect(input["dryRun"]).toBe(true);
  });

  it("prefers what was typed over the environment, and the environment over the default", async () => {
    process.env["TEST_URL"] = "https://from-env.test";
    const fromEnv = await canonicalFromCli(command, { slots: { project: "p", ids: ["1"] }, options: {} });
    expect(fromEnv["url"]).toBe("https://from-env.test");

    const typed = await canonicalFromCli(command, {
      slots: { project: "p", ids: ["1"] },
      options: { "--url": "https://typed.test" },
    });
    expect(typed["url"]).toBe("https://typed.test");
  });

  it("refuses a value the coercer does not accept, by the name that was typed", async () => {
    await expect(canonicalFromCli(command, {
      slots: { project: "p", ids: ["1"] },
      options: { "--status": "half" },
    })).rejects.toThrow("--status must be one of open, done");
  });

  it("refuses a missing required slot", async () => {
    await expect(canonicalFromCli(command, { slots: { ids: ["1"] }, options: {} }))
      .rejects.toThrow("project is required");
  });

  it("reads an already-typed object the same way, whatever each value arrived as", async () => {
    const input = await canonicalFromObject(command, { project: "p", ids: [1, "2"], limit: "5" });
    expect(input).toEqual({ project: "p", ids: [1, 2], limit: 5 });
  });

  /*
   * The bounds hold on every surface, not only the one where values are text.
   *
   * Each of these was accepted before: a JSON number never reached the coercer
   * because it was not a string, and `oneOf` never reached it at all because
   * its own type *is* string. So the same command refused `--age -5` at the
   * terminal and created the record over HTTP.
   */
  it("enforces a bound on a value that arrived as a number", async () => {
    await expect(canonicalFromObject(command, { project: "p", ids: [1], limit: 0 }))
      .rejects.toThrow("limit must be a positive integer");
  });

  it("enforces a bound inside a list of numbers", async () => {
    await expect(canonicalFromObject(command, { project: "p", ids: [0] }))
      .rejects.toThrow("ids must be a positive integer");
  });

  it("enforces oneOf, whose own type is string", async () => {
    await expect(canonicalFromObject(command, { project: "p", ids: [1], status: "half" }))
      .rejects.toThrow("status must be one of open, done");
  });

  /*
   * The same fault, named twice, because the two callers gave it two names.
   * A client that sent `{"limit": 0}` has no `--limit` to correct, and telling
   * it about one sends it looking for a flag in a JSON body.
   */
  it("names a fault the way the caller named the field", async () => {
    await expect(canonicalFromCli(command, { slots: { project: "p", ids: ["1"] }, options: { "--limit": "0" } }))
      .rejects.toThrow("--limit must be a positive integer");
    await expect(canonicalFromObject(command, { ids: [1] }))
      .rejects.toThrow("project is required");
  });

  it("treats an explicit null as nothing given", async () => {
    const input = await canonicalFromObject(command, { project: "p", ids: [1], limit: null });
    expect(input["limit"]).toBe(20);
  });

  it("fills a declared field from standard input when nothing was given for it", async () => {
    const withStdin: Command = { ...command, stdin: "project", pattern: ["case", "list", ":project?"] };
    const input = await canonicalFromCli(withStdin, { slots: {}, options: {}, stdin: "piped" });
    expect(input["project"]).toBe("piped");
  });

  /*
   * A flag nobody typed is left out of the input.
   *
   * An absent key means the flag was not typed, and `false` means it was typed
   * turned off. An option that is on unless it is turned off is declared
   * positively, and a caller that finds no key reads its default from wherever
   * else it keeps one, such as a configuration file.
   */
  it("leaves a flag nobody typed out of the input", async () => {
    expect(await canonicalFromCli(toggle, { slots: {}, options: {} })).toEqual({});
    expect(await canonicalFromObject(toggle, {})).toEqual({});
  });

  it("keeps a flag that was typed, either way round", async () => {
    const typed = (argv: string[]) => tokenize(optionTable(toggle.options ?? [], false), argv, { permissive: false });
    expect(await canonicalFromCli(toggle, { slots: {}, ...typed(["--update-check"]) })).toEqual({ updateCheck: true });
    expect(await canonicalFromCli(toggle, { slots: {}, ...typed(["--no-update-check"]) })).toEqual({ updateCheck: false });
  });
});

describe("a file field", () => {
  const upload = (repeatable: boolean): Command => ({
    id: "logo.upload",
    pattern: ["logo", "upload"],
    summary: "",
    options: [{ name: "--file", value: "PATH", description: "", coerce: coerce.file, repeatable }],
    run: () => {},
  });

  it("is found on an option, given once or repeated", () => {
    expect(hasFileInput(upload(false))).toBe(true);
    expect(hasFileInput(upload(true))).toBe(true);
  });

  it("is not found on a command with text options only", () => {
    expect(hasFileInput(command)).toBe(false);
  });
});
