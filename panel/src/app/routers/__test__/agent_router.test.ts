import Koa from "koa";
import { koaBody } from "koa-body";
import http from "http";
import { AddressInfo } from "net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const calls: { event: string; data: any }[] = [];
const state = {
  owns: true,
  canFileManager: true,
  listRoot: [
    { name: "world", type: 0 },
    { name: "backups", type: 0 },
    { name: "server.jar", type: 1 }
  ]
};

vi.mock("../../middleware/permission", () => ({
  default: () => async (_ctx: any, next: Function) => next()
}));
vi.mock("../../middleware/limit", () => ({
  speedLimit: () => async (_ctx: any, next: Function) => next()
}));
vi.mock("../../service/permission_service", () => ({
  isHaveInstanceByUuid: () => state.owns
}));
vi.mock("../../service/passport_service", () => ({
  getUserUuid: () => "u1",
  getUserPermission: () => 1
}));
vi.mock("../../service/operation_logger", () => ({
  operationLogger: { log: vi.fn() },
  getOperationLoggerOperator: () => ({})
}));
vi.mock("../../service/instance_name_service", () => ({
  getInstanceNameSafely: async () => "inst"
}));
vi.mock("../../i18n", () => ({ $t: (k: string) => k }));
vi.mock("../../setting", () => ({
  get systemConfig() {
    return { canFileManager: state.canFileManager };
  }
}));
vi.mock("../../service/remote_service", () => ({
  default: { getInstance: () => ({}) }
}));
vi.mock("../../service/remote_command", () => ({
  default: class {
    async request(event: string, data: any) {
      calls.push({ event, data });
      if (event === "file/edit") return data.text === undefined ? "motd=hi" : true;
      if (event === "file/list") return { items: data.target === "/" ? state.listRoot : [] };
      return true;
    }
  }
}));

import router from "../agent_router";

let server: http.Server;
let base = "";

async function call(method: string, path: string, body?: any) {
  const res = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, body: json };
}

beforeAll(async () => {
  const app = new Koa();
  app.use(async (ctx, next) => {
    try {
      await next();
    } catch (e: any) {
      ctx.status = 500;
      ctx.body = { error: e.message };
    }
  });
  app.use(koaBody({ jsonLimit: "20mb" }));
  app.use(router.routes());
  server = http.createServer(app.callback());
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/agent/v1`;
});
afterAll(() => server.close());
beforeEach(() => {
  calls.length = 0;
  state.owns = true;
  state.canFileManager = true;
});

const Q = "daemonId=d1&uuid=i1";

describe("agent_router", () => {
  it("reads a file", async () => {
    const r = await call(
      "GET",
      `/files/read?${Q}&target=${encodeURIComponent("/server.properties")}`
    );
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ target: "/server.properties", content: "motd=hi" });
  });

  it("writes a file through file/edit with the text", async () => {
    const r = await call("PUT", `/files/write?${Q}`, { target: "/a.txt", content: "x=1\n" });
    expect(r.status).toBe(200);
    expect(calls.find((c) => c.event === "file/edit")?.data).toMatchObject({
      instanceUuid: "i1",
      target: "/a.txt",
      text: "x=1\n"
    });
  });

  it("rejects oversized writes", async () => {
    const r = await call("PUT", `/files/write?${Q}`, {
      target: "/a",
      content: "a".repeat(5 * 1024 * 1024 + 1)
    });
    expect(r.status).not.toBe(200);
    expect(JSON.stringify(r.body)).toContain("too large");
    expect(calls.length).toBe(0);
  });

  it("denies instances the caller does not own, without calling the daemon", async () => {
    state.owns = false;
    const r = await call("GET", `/files/read?${Q}&target=/x`);
    expect(r.status).toBe(403);
    expect(calls.length).toBe(0);
  });

  it("denies normal users when the file manager is disabled", async () => {
    state.canFileManager = false;
    const r = await call("GET", `/files/read?${Q}&target=/x`);
    expect(r.status).toBe(403);
    expect(calls.length).toBe(0);
  });

  it("creates a backup that excludes the backups directory", async () => {
    const r = await call("POST", `/backups?${Q}`, { name: "before-update" });
    expect(r.status).toBe(200);
    const zip = calls.find((c) => c.event === "file/compress")!;
    expect(zip.data.source).toBe("/backups/before-update.zip");
    expect(zip.data.targets).toEqual(["/world", "/server.jar"]);
    expect(zip.data.type).toBe(1);
  });

  it.each(["../evil", "a/b", "..", ".hidden", "x y", "a".repeat(101)])(
    "rejects backup name %s",
    async (name) => {
      const r = await call("POST", `/backups?${Q}`, { name });
      expect(r.status).not.toBe(200);
      expect(JSON.stringify(r.body)).toContain("Invalid backup name");
      expect(calls.some((c) => c.event === "file/compress")).toBe(false);
    }
  );

  it("deletes only a validated backup path", async () => {
    const ok = await call("DELETE", `/backups?${Q}&name=before-update.zip`);
    expect(ok.status).toBe(200);
    expect(calls.find((c) => c.event === "file/delete")?.data.targets).toEqual([
      "/backups/before-update.zip"
    ]);
    calls.length = 0;
    const bad = await call(
      "DELETE",
      `/backups?${Q}&name=${encodeURIComponent("../../etc/passwd")}`
    );
    expect(bad.status).not.toBe(200);
    expect(calls.length).toBe(0);
  });
});
