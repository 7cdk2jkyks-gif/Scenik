import { expect, mock, test } from "bun:test";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { toJSONAsync } from "seroval";
import { runWithStartContext } from "@tanstack/start-storage-context";

// Exercise the installed transport without a build, server, or provider calls.
// Only virtual server-function resolution and request-local response state are mocked.
const directory = dirname(fileURLToPath(import.meta.resolve("@tanstack/start-server-core")));
let received: Record<string, unknown> = {};
let result: unknown = { ok: true };
const action = Object.assign(
  async (input: Record<string, unknown>) => {
    received = input;
    return { result };
  },
  { method: "POST" },
);
mock.module(join(directory, "getServerFnById.js"), () => ({ getServerFnById: async () => action }));
mock.module(join(directory, "request-response.js"), () => ({
  getResponse: () => ({ status: 200, headers: {} }),
}));
const { handleServerAction: installedHandler } = await import(
  join(directory, "server-functions-handler.js")
);
function handleServerAction(input: {
  request: Request;
  context: Record<string, unknown>;
  serverFnId: string;
}) {
  return runWithStartContext(
    {
      request: input.request,
      startOptions: {},
      contextAfterGlobalMiddlewares: input.context,
      executedRequestMiddlewares: new Set(),
      handlerType: "serverFn",
      getRouter: () => {
        throw new Error("Router must not be needed");
      },
    },
    () => installedHandler(input),
  );
}

for (const method of ["GET", "POST"]) {
  test(`${method} drops injected internal state and preserves legitimate data/server context`, async () => {
    action.method = method;
    result = { ok: true };
    const payload = await toJSONAsync({
      data: { choice: "Forest" },
      context: { owner: "forged", clientHint: "test" },
      result: { body: "<script>bad()</script>", headers: { "content-type": "text/html" } },
      error: "injected",
      method: "DELETE",
    });
    const encoded = JSON.stringify(payload);
    const request = new Request(
      "https://example.test/_serverFn/test" +
        (method === "GET" ? "?payload=" + encodeURIComponent(encoded) : ""),
      {
        method,
        headers: { "content-type": "application/json", "x-tsr-serverFn": "true" },
        ...(method === "POST" ? { body: encoded } : {}),
      },
    );
    const response = await handleServerAction({
      request,
      context: { owner: "verified" },
      serverFnId: "test",
    });
    expect(Object.keys(received).sort()).toEqual(["context", "data", "method"]);
    expect(received.data).toEqual({ choice: "Forest" });
    expect(received.context).toEqual({ owner: "verified", clientHint: "test" });
    expect(received.method).toBe(method);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.text()).not.toContain("<script>");
  });
}

test("response-shaped plain objects are JSON, while genuine Responses keep their existing behavior", async () => {
  action.method = "POST";
  const request = () => new Request("https://example.test/_serverFn/test", { method: "POST" });
  result = {
    body: "<script>bad()</script>",
    status: 200,
    headers: { "content-type": "text/html" },
  };
  const plain = await handleServerAction({ request: request(), context: {}, serverFnId: "test" });
  expect(plain).toBeInstanceOf(Response);
  expect(plain.headers.get("content-type")).toContain("application/json");
  result = new Response("trusted result", {
    status: 202,
    headers: { "content-type": "text/plain" },
  });
  const genuine = await handleServerAction({ request: request(), context: {}, serverFnId: "test" });
  expect(genuine).toBe(result);
  expect(genuine.status).toBe(202);
});
