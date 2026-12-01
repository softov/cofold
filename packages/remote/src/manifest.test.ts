import type { HttpBinding, Transport } from "./types/manifest.js";
import type { OpenApiDocument } from "./types/openapi.js";
import { describe, expect, it } from "vitest";
import { coerce, createRegistry, output } from "@cofold/commands";
import { Program } from "@cofold/terminal";
import { manifestFrom, commandsFrom } from "./manifest.js";
import { manifestFromOpenApi } from "./openapi.js";
import { httpTransport } from "./http.js";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function service() {
  const registry = createRegistry({ groups: [{ name: "pets", title: "Pets" }] })
    .provide("pets", { resolve: () => [{ id: "1", name: "Ada" }] });
  registry.register(registry.command({
    id: "pet.list",
    group: "pets",
    pattern: ["pet", "list"],
    summary: "List the pets",
    needs: ["pets"],
    options: [{ name: "--limit", value: "N", description: "How many", coerce: coerce.integer({ min: 1, max: 100 }) }],
    meta: { http: { method: "GET", path: "/pets", query: ["limit"] } satisfies HttpBinding },
    run: (context) => output(context.pets),
  }));
  return registry;
}

describe("the round trip", () => {
  it("describes a registry and builds it back into the same command", async () => {
    const manifest = manifestFrom(service(), { name: "pets", version: "1.0.0" });
    expect(manifest.commands).toHaveLength(1);
    expect(manifest.commands[0]?.options?.[0]).toMatchObject({
      name: "--limit",
      // The schema travels whole, so a client holds the value to the rule the
      // service declared rather than to a flattening of it.
      schema: { type: "integer", minimum: 1, maximum: 100 },
    });

    const calls: { binding: HttpBinding; input: Record<string, unknown> }[] = [];
    const transport: Transport = {
      request: (binding, input) => { calls.push({ binding, input: { ...input } }); return Promise.resolve([{ id: "1" }]); },
    };

    const client = createRegistry().provide("transport", { resolve: () => transport });
    client.register(...commandsFrom(manifest));

    const out: string[] = [];
    const program = new Program({
      name: "client", version: "0", registry: client,
      io: { out: (text) => { out.push(text); }, err: () => {} },
    });

    expect(await program.run(["pet", "list", "--limit", "5", "--json"])).toBe(0);
    expect(calls[0]?.binding.path).toBe("/pets");
    expect(calls[0]?.input).toEqual({ limit: 5 });
    expect(JSON.parse(out.join(""))).toEqual([{ id: "1" }]);
  });

  it("refuses locally what the server would have refused, because the bounds travel", async () => {
    const manifest = manifestFrom(service(), { name: "pets", version: "1.0.0" });
    const client = createRegistry().provide("transport", {
      resolve: (): Transport => ({ request: () => Promise.reject(new Error("must not be called")) }),
    });
    client.register(...commandsFrom(manifest));
    const program = new Program({ name: "client", version: "0", registry: client, io: { out: () => {}, err: () => {} } });
    await expect(program.run(["pet", "list", "--limit", "999"])).rejects.toThrow(/--limit must be an integer/u);
  });

  it("carries the effect and the resource there and back", () => {
    const registry = service();
    registry.action({
      id: "pet.remove", group: "pets", summary: "Remove a pet",
      effect: "remove", resource: { kind: "pet", key: "id" },
      input: { id: { type: "string" } }, required: ["id"],
      surfaces: { cli: { pattern: ["pet", "remove", ":id"] }, http: { method: "DELETE", path: "/pets/{id}" } },
      run: () => output(null),
    });
    const manifest = manifestFrom(registry, { name: "pets", version: "1.0.0" });
    const described = manifest.commands.find((command) => command.id === "pet.remove");
    expect(described).toMatchObject({ effect: "remove", resource: { kind: "pet", key: "id" } });

    const rebuilt = commandsFrom(manifest).find((command) => command.id === "pet.remove")!;
    expect(rebuilt).toMatchObject({ effect: "remove", resource: { kind: "pet", key: "id" } });
    // Registering checks the key against the input the manifest rebuilt.
    expect(() => createRegistry().register(rebuilt)).not.toThrow();
  });

  it("writes no effect or resource key for a command with neither", () => {
    const [listed] = manifestFrom(service(), { name: "pets", version: "1.0.0" }).commands;
    expect(listed).not.toHaveProperty("effect");
    expect(listed).not.toHaveProperty("resource");
  });

  it("publishes only the commands that carry a binding", () => {
    const registry = service();
    registry.register({ id: "local", pattern: ["doctor"], summary: "", group: "pets", run: () => {} });
    const manifest = manifestFrom(registry, { name: "pets", version: "1.0.0" });
    expect(manifest.commands.map((command) => command.id)).toEqual(["pet.list"]);
  });
});

describe("reading OpenAPI", () => {
  const document: OpenApiDocument = {
    info: { title: "petstore", version: "1.0.0" },
    paths: {
      "/pets": {
        get: {
          operationId: "listPets", tags: ["pets"], summary: "List the pets",
          parameters: [{ name: "limit", in: "query", schema: { type: "integer", minimum: 1 } }],
        },
      },
      "/pets/{id}": {
        get: {
          operationId: "showPetById", tags: ["pets"], summary: "Show one pet",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        },
      },
      "/internal/metrics": { get: { operationId: "metrics", "x-cli": { skip: true }, summary: "" } },
    },
  };

  it("names commands by path, and takes path parameters as slots", () => {
    const manifest = manifestFromOpenApi(document);
    expect(manifest.commands.map((command) => command.pattern.join(" ")))
      .toEqual(["pets", "pets :id"]);
  });

  it("leaves out what the document asked to leave out", () => {
    const manifest = manifestFromOpenApi(document);
    expect(manifest.commands.some((command) => command.id === "metrics")).toBe(false);
  });

  it("honours an x-cli pattern over the derived one", () => {
    const manifest = manifestFromOpenApi({
      paths: { "/pets": { post: { operationId: "createPet", tags: ["pets"], "x-cli": { pattern: ["pet", "new"] } } } },
    });
    expect(manifest.commands[0]?.pattern).toEqual(["pet", "new"]);
  });
});

describe("the files a binding reads", () => {
  /*
   * A manifest may come from a server, and `files` names what the client reads
   * from disk. Only a field that its own schema calls a file is read as one.
   */
  it("keeps only the fields whose schema is a file", () => {
    const [command] = commandsFrom({ cofold: 1, program: { name: "t", version: "0" }, commands: [{
      id: "logo.upload",
      pattern: ["logo", "upload"],
      summary: "",
      options: [
        { name: "--file", description: "", schema: { type: "string", format: "file" } },
        { name: "--title", description: "", schema: { type: "string" } },
      ],
      http: { method: "POST", path: "/logo", contentType: "multipart/form-data", files: { file: "image/png", title: "text/plain" } },
    }] });
    expect((command!.meta?.["http"] as HttpBinding).files).toEqual({ file: "image/png" });
  });
});

/** A command with a file field and an HTTP binding, beside one with text only. */
function uploads() {
  const registry = createRegistry();
  registry.register(
    registry.command({
      id: "logo.upload", pattern: ["logo", "upload"], summary: "Upload a logo",
      options: [{ name: "--file", value: "PATH", description: "The logo", coerce: coerce.file, required: true }],
      meta: { http: { method: "POST", path: "/logo" } },
      run: (context) => output({ path: context.value("file") }),
    }),
    registry.command({
      id: "logo.name", pattern: ["logo", "name"], summary: "Name the logo",
      options: [{ name: "--title", value: "TITLE", description: "The name" }],
      meta: { http: { method: "POST", path: "/logo/name" } },
      run: () => output({ named: true }),
    }),
  );
  return registry;
}

describe("manifestFrom and a file", () => {
  it("leaves out a command that takes a file", () => {
    expect(manifestFrom(uploads(), { name: "t", version: "0" }).commands.map((command) => command.id)).toEqual(["logo.name"]);
  });
});

describe("an upload, from the document to the server", () => {
  it("imports a multipart operation, and its --file sends the file", async () => {
    const directory = await mkdtemp(join(tmpdir(), "cofold-upload-"));
    try {
      const path = join(directory, "logo.png");
      await writeFile(path, "PNG bytes");
      const manifest = manifestFromOpenApi({ paths: { "/logo/upload": { post: { requestBody: { content: {
        "multipart/form-data": {
          schema: { type: "object", properties: { file: { type: "string", format: "binary" }, title: { type: "string" } }, required: ["file"] },
          encoding: { file: { contentType: "image/png" } },
        },
      } } } } } });

      const received: FormData[] = [];
      const fetch = (async (url: URL | string, init: RequestInit = {}) => {
        received.push(await new Request(url, init).formData());
        return { ok: true, status: 200, text: async () => Promise.resolve('{"saved":true}') } as Response;
      }) as typeof globalThis.fetch;
      const client = createRegistry().provide("transport", { resolve: () => httpTransport({ baseUrl: "http://service.test", fetch }) });
      client.register(...commandsFrom(manifest));
      const out: string[] = [];
      const program = new Program({ name: "client", version: "0", registry: client, io: { out: (text) => { out.push(text); }, err: () => {} } });

      expect(await program.run(["logo", "upload", "--file", path, "--title", "Logo", "--json"])).toBe(0);
      const file = received[0]?.get("file") as File;
      expect([file.name, file.type, await file.text()]).toEqual(["logo.png", "image/png", "PNG bytes"]);
      expect(received[0]?.get("title")).toBe("Logo");
      expect(JSON.parse(out.join(""))).toEqual({ saved: true });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
