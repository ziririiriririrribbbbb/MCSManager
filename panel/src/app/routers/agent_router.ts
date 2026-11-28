import Router from "@koa/router";
import { ROLE } from "../entity/user";
import { $t } from "../i18n";
import { speedLimit } from "../middleware/limit";
import permission from "../middleware/permission";
import validator from "../middleware/validator";
import { getInstanceNameSafely } from "../service/instance_name_service";
import { getOperationLoggerOperator, operationLogger } from "../service/operation_logger";
import { getUserPermission, getUserUuid } from "../service/passport_service";
import { isHaveInstanceByUuid } from "../service/permission_service";
import RemoteRequest from "../service/remote_command";
import RemoteServiceSubsystem from "../service/remote_service";
import { systemConfig } from "../setting";

// Thin, documented REST facade for AI agents / scripts (see docs/agent-api.md).
// It adds NO new capability: every route delegates to an existing daemon file command and applies
// the same instance-ownership + file-manager checks as /api/files/*. Authentication is the normal
// `x-request-api-key` header handled by the permission middleware.
const router = new Router({ prefix: "/agent/v1" });

const BACKUP_DIR = "backups";
const MAX_WRITE_BYTES = 5 * 1024 * 1024;
const BACKUP_NAME_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

// Same gate as /api/files/*: the caller must own the instance and file management must be on.
router.use(async (ctx, next) => {
  if (systemConfig?.canFileManager === false && getUserPermission(ctx) < ROLE.ADMIN) {
    ctx.status = 403;
    ctx.body = $t("TXT_CODE_router.file.off");
    return;
  }
  const daemonId = String(ctx.query.daemonId);
  const instanceUuid = String(ctx.query.uuid);
  if (!isHaveInstanceByUuid(getUserUuid(ctx), daemonId, instanceUuid)) {
    ctx.status = 403;
    ctx.body = $t("TXT_CODE_permission.forbiddenInstance");
    return;
  }
  await next();
});

function checkTarget(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 1024)
    throw new Error("Invalid 'target': a non-empty string (max 1024 chars) is required");
  if (value.includes("\0")) throw new Error("Invalid 'target'");
  return value;
}

function remote(daemonId: string) {
  const service = RemoteServiceSubsystem.getInstance(daemonId);
  if (!service) throw new Error($t("TXT_CODE_dd559000") + ` Daemon ID: ${daemonId}`);
  return new RemoteRequest(service);
}

// Read a text file (the daemon refuses files above its edit-size limit).
router.get(
  "/files/read",
  permission({ level: ROLE.USER }),
  speedLimit(0.2),
  validator({ query: { daemonId: String, uuid: String, target: String } }),
  async (ctx) => {
    const target = checkTarget(ctx.query.target);
    const content = await remote(String(ctx.query.daemonId)).request(
      "file/edit",
      { instanceUuid: String(ctx.query.uuid), target },
      100000
    );
    ctx.body = { target, content: typeof content === "string" ? content : "" };
  }
);

// Create or overwrite a text file. Body: { "target": "/server.properties", "content": "..." }
router.put(
  "/files/write",
  permission({ level: ROLE.USER }),
  speedLimit(0.5),
  validator({
    query: { daemonId: String, uuid: String },
    body: { target: String, content: String }
  }),
  async (ctx) => {
    const daemonId = String(ctx.query.daemonId);
    const instanceUuid = String(ctx.query.uuid);
    const target = checkTarget(ctx.request.body.target);
    const content = String(ctx.request.body.content);
    if (Buffer.byteLength(content, "utf-8") > MAX_WRITE_BYTES)
      throw new Error(`Content too large (max ${MAX_WRITE_BYTES} bytes); use the upload API`);
    await remote(daemonId).request("file/edit", { instanceUuid, target, text: content }, 100000);
    operationLogger.log("instance_file_update", {
      ...getOperationLoggerOperator(ctx),
      instance_id: instanceUuid,
      daemon_id: daemonId,
      instance_name: await getInstanceNameSafely(daemonId, instanceUuid),
      file: target
    });
    ctx.body = { target, bytes: Buffer.byteLength(content, "utf-8") };
  }
);

// ---- Backups: zip archives stored in <instance>/backups/ (built on file/compress) ----

router.get(
  "/backups",
  permission({ level: ROLE.USER }),
  speedLimit(0.5),
  validator({ query: { daemonId: String, uuid: String } }),
  async (ctx) => {
    const instanceUuid = String(ctx.query.uuid);
    let items: { name: string; type: number }[] = [];
    try {
      const res = await remote(String(ctx.query.daemonId)).request("file/list", {
        instanceUuid,
        target: `/${BACKUP_DIR}`,
        page: 0,
        pageSize: 1000,
        fileName: ""
      });
      items = res?.items ?? [];
    } catch (err) {
      items = []; // no backups directory yet
    }
    ctx.body = items.filter((i) => i.type === 1 && i.name.endsWith(".zip")).map((i: any) => i);
  }
);

// Body: { "name": "optional-name" }  -> /backups/<name>.zip
router.post(
  "/backups",
  permission({ level: ROLE.USER }),
  speedLimit(5),
  validator({ query: { daemonId: String, uuid: String } }),
  async (ctx) => {
    const daemonId = String(ctx.query.daemonId);
    const instanceUuid = String(ctx.query.uuid);
    const name = String(
      ctx.request.body?.name || `backup-${new Date().toISOString().replace(/[:.]/g, "-")}`
    );
    if (!BACKUP_NAME_REGEX.test(name) || name.includes(".."))
      throw new Error("Invalid backup name: use letters, digits, '.', '_' or '-' (max 100 chars)");
    const api = remote(daemonId);
    try {
      await api.request("file/mkdir", { instanceUuid, target: `/${BACKUP_DIR}` });
    } catch (err) {
      // already exists
    }
    // Everything in the instance root except the backups directory itself.
    const root = await api.request("file/list", {
      instanceUuid,
      target: "/",
      page: 0,
      pageSize: 5000,
      fileName: ""
    });
    const targets = (root?.items ?? [])
      .filter((i: { name: string }) => i.name !== BACKUP_DIR)
      .map((i: { name: string }) => `/${i.name}`);
    if (targets.length === 0) throw new Error("Nothing to back up");
    await api.request(
      "file/compress",
      { instanceUuid, source: `/${BACKUP_DIR}/${name}.zip`, targets, type: 1, code: "utf-8" },
      0
    );
    operationLogger.log("instance_file_compress", {
      ...getOperationLoggerOperator(ctx),
      instance_id: instanceUuid,
      daemon_id: daemonId,
      instance_name: await getInstanceNameSafely(daemonId, instanceUuid),
      file: `/${BACKUP_DIR}/${name}.zip`,
      targets
    });
    ctx.body = { name: `${name}.zip`, path: `/${BACKUP_DIR}/${name}.zip` };
  }
);

router.delete(
  "/backups",
  permission({ level: ROLE.USER }),
  speedLimit(1),
  validator({ query: { daemonId: String, uuid: String, name: String } }),
  async (ctx) => {
    const name = String(ctx.query.name).replace(/\.zip$/, "");
    if (!BACKUP_NAME_REGEX.test(name) || name.includes(".."))
      throw new Error("Invalid backup name");
    const daemonId = String(ctx.query.daemonId);
    const instanceUuid = String(ctx.query.uuid);
    await remote(daemonId).request("file/delete", {
      instanceUuid,
      targets: [`/${BACKUP_DIR}/${name}.zip`]
    });
    operationLogger.log("instance_file_delete", {
      ...getOperationLoggerOperator(ctx),
      instance_id: instanceUuid,
      daemon_id: daemonId,
      instance_name: await getInstanceNameSafely(daemonId, instanceUuid),
      file: `/${BACKUP_DIR}/${name}.zip`
    });
    ctx.body = true;
  }
);

export default router;
