# Agent / script REST API

Everything an automation (or AI agent) needs to drive the panel with an **API key**: instances,
console, files (read / write / edit / copy / delete / unzip / upload), backups and scheduled tasks.
All routes already exist in the panel (`/api/...`); `/api/agent/v1/*` adds a few clean wrappers
for file read/write and backups. No third-party service is involved.

## 1. Authentication

1. Panel → *Settings*: `enableApiKey` is `ONLY_ADMIN` by default (only administrators may create keys).
2. Log in as an administrator → *Personal settings* → enable API key. The key is 64 hex characters
   (256-bit). **Enabling it again rotates the key; the old one stops working immediately.**
3. Send the key in the header on every request:

```bash
export PANEL="https://panel.example.com"      # your reverse-proxy URL
export KEY="<64-hex-api-key>"                  # keep it in a secret store, never in code or URLs
curl -s -H "x-request-api-key: $KEY" "$PANEL/api/service/remote_services_list"
```

Rules:

- **Header only.** `?apikey=` is rejected (URLs end up in logs).
- Invalid/malformed keys count as failed attempts; after 5 failures within 10 minutes the IP is
  blocked for 10 minutes (same counter as password login).
- An **administrator key** can use every route below. A normal user key can only use the routes
  marked *user* on instances that were assigned to that user.

Every response uses one envelope:

```json
{ "status": 200, "data": "<result>", "time": 1700000000000 }
```

`status` is `200` on success; errors return a non-200 `status` and an error text in `data`.
Parameters named `daemonId` (node id) and `uuid` (instance id) are query parameters.

## 2. Nodes and instances

| Action | Request | Role |
| --- | --- | --- |
| List nodes | `GET /api/service/remote_services_list` | admin |
| List instances of a node | `GET /api/service/remote_service_instances?daemonId=D&page=1&page_size=50` | admin |
| Instance detail/status | `GET /api/instance?daemonId=D&uuid=I` | user |
| Create instance | `POST /api/instance?daemonId=D` (JSON config, below) | admin |
| Update config | `PUT /api/instance?daemonId=D&uuid=I` (JSON config) | admin |
| Delete instance(s) | `DELETE /api/instance?daemonId=D` body `{"uuids":["I"],"deleteFile":true}` | admin |
| Start | `GET /api/protected_instance/open?daemonId=D&uuid=I` | user |
| Stop | `GET /api/protected_instance/stop?daemonId=D&uuid=I` | user |
| Restart | `GET /api/protected_instance/restart?daemonId=D&uuid=I` | user |
| Kill | `GET /api/protected_instance/kill?daemonId=D&uuid=I` | user |
| Send console command | `GET /api/protected_instance/command?daemonId=D&uuid=I&command=say%20hi` | user |
| Read console output | `GET /api/protected_instance/outputlog?daemonId=D&uuid=I&size=64KB` | user |

```bash
# status + start + command + last 64 KB of console
curl -s -H "x-request-api-key: $KEY" "$PANEL/api/instance?daemonId=$D&uuid=$I"
curl -s -H "x-request-api-key: $KEY" "$PANEL/api/protected_instance/open?daemonId=$D&uuid=$I"
curl -s -H "x-request-api-key: $KEY" -G "$PANEL/api/protected_instance/command" \
     --data-urlencode "daemonId=$D" --data-urlencode "uuid=$I" --data-urlencode "command=list"
curl -s -H "x-request-api-key: $KEY" "$PANEL/api/protected_instance/outputlog?daemonId=$D&uuid=$I&size=64KB"
```

Create a Minecraft Java instance (the daemon fills in every field you omit):

```bash
curl -s -X POST -H "x-request-api-key: $KEY" -H "Content-Type: application/json" \
  "$PANEL/api/instance?daemonId=$D" -d '{
    "nickname": "survival",
    "startCommand": "java -Xmx2G -jar server.jar nogui",
    "stopCommand": "stop",
    "cwd": "/srv/mcsmanager/daemon/data/InstanceData/survival",
    "ie": "utf-8", "oe": "utf-8", "fileCode": "utf-8",
    "type": "minecraft/java",
    "processType": "general"
  }'
```

The response contains `instanceUuid`. (`cwd` must be a directory the daemon user can write.)

## 3. Files (all instance folders)

Paths (`target`) are relative to the instance directory and may start with `/`. Path traversal
outside the instance directory is rejected by the daemon.

### 3.1 Read, write, edit (agent facade)

```bash
# READ  GET /api/agent/v1/files/read?daemonId&uuid&target
curl -s -H "x-request-api-key: $KEY" -G "$PANEL/api/agent/v1/files/read" \
  --data-urlencode "daemonId=$D" --data-urlencode "uuid=$I" --data-urlencode "target=/server.properties"
# → {"status":200,"data":{"target":"/server.properties","content":"motd=..."}}

# WRITE (create or overwrite, max 5 MiB)  PUT /api/agent/v1/files/write
curl -s -X PUT -H "x-request-api-key: $KEY" -H "Content-Type: application/json" \
  "$PANEL/api/agent/v1/files/write?daemonId=$D&uuid=$I" \
  -d '{"target":"/server.properties","content":"motd=Hello\nmax-players=20\n"}'
# → {"status":200,"data":{"target":"/server.properties","bytes":29}}
```

**Edit** = read, change the text, write it back. Reads above the daemon edit-size limit fail; use
download instead for big files.

### 3.2 List, create, copy, move, delete, zip

| Action | Request | Body |
| --- | --- | --- |
| List | `GET /api/files/list?daemonId&uuid&target=/&page=0&page_size=100` | – |
| New empty file | `POST /api/files/touch?daemonId&uuid` | `{"target":"/a.txt"}` |
| New folder | `POST /api/files/mkdir?daemonId&uuid` | `{"target":"/plugins"}` |
| Copy | `POST /api/files/copy?daemonId&uuid` | `{"targets":[["/a.txt","/b.txt"]]}` |
| Move / rename | `PUT /api/files/move?daemonId&uuid` | `{"targets":[["/a.txt","/old/a.txt"]]}` |
| Delete | `DELETE /api/files?daemonId&uuid` | `{"targets":["/old/a.txt"]}` |
| Zip | `POST /api/files/compress?daemonId&uuid` | `{"source":"/out.zip","targets":["/world"],"type":1,"code":"utf-8"}` |
| **Unzip** | `POST /api/files/compress?daemonId&uuid` | `{"source":"/mods.zip","targets":"/mods","type":2,"code":"utf-8"}` |
| Download from URL | `POST /api/files/download_from_url?daemonId&uuid` | `{"url":"https://…/server.jar","file_name":"server.jar"}` |

```bash
curl -s -H "x-request-api-key: $KEY" \
  "$PANEL/api/files/list?daemonId=$D&uuid=$I&target=/&page=0&page_size=100"
curl -s -X DELETE -H "x-request-api-key: $KEY" -H "Content-Type: application/json" \
  "$PANEL/api/files?daemonId=$D&uuid=$I" -d '{"targets":["/logs/old.log"]}'
```

`download_from_url` is server-side SSRF-guarded (private/loopback targets are refused).

### 3.3 Upload a jar (two steps)

```bash
# 1) ask for an upload ticket (valid for a short time)
T=$(curl -s -H "x-request-api-key: $KEY" \
  "$PANEL/api/files/upload?daemonId=$D&uuid=$I&upload_dir=/")
PASS=$(echo "$T" | jq -r .data.password); ADDR=$(echo "$T" | jq -r .data.addr)
# 2) multipart POST, field name "file". With dataPlane=proxy (default) ADDR is the panel itself.
curl -s -X POST -F "file=@server.jar" "$ADDR/upload/$PASS"
```

Download works the same way: `GET /api/files/download?daemonId&uuid&file_name=/world.zip` returns
`{password, addr}`; then `GET $ADDR/download/$PASS/world.zip`.

## 4. Backups (zip, stored inside the instance)

Backups are zip files under `<instance>/backups/` (everything except `backups/` itself). Restore =
unzip (§3.2) into the instance root.

```bash
# create (name optional → backup-<timestamp>)
curl -s -X POST -H "x-request-api-key: $KEY" -H "Content-Type: application/json" \
  "$PANEL/api/agent/v1/backups?daemonId=$D&uuid=$I" -d '{"name":"before-update"}'
# list
curl -s -H "x-request-api-key: $KEY" "$PANEL/api/agent/v1/backups?daemonId=$D&uuid=$I"
# delete
curl -s -X DELETE -H "x-request-api-key: $KEY" \
  "$PANEL/api/agent/v1/backups?daemonId=$D&uuid=$I&name=before-update"
```

Stop the instance first for a consistent world copy (or `save-off` / `save-all` via the console).

## 5. Scheduled tasks

| Action | Request |
| --- | --- |
| List | `GET /api/protected_schedule?daemonId&uuid` |
| Create | `POST /api/protected_schedule?daemonId&uuid` |
| Delete | `DELETE /api/protected_schedule?daemonId&uuid&task_name=NAME` |

`type`: `1` = interval (`time` in seconds), `2` = cron-like cycle, `3` = specific time.
Action types: `command`, `start`, `stop`, `restart`, `kill`, `delay`.

```bash
curl -s -X POST -H "x-request-api-key: $KEY" -H "Content-Type: application/json" \
  "$PANEL/api/protected_schedule?daemonId=$D&uuid=$I" -d '{
    "name":"nightly-restart","count":-1,"type":1,"time":"86400",
    "actions":[{"type":"command","payload":"say restarting"},
               {"type":"delay","payload":"10"},
               {"type":"restart","payload":""}]}'
```

## 6. Operational notes

- Requests from one IP are throttled; 5 failed credential attempts → temporary ban.
- Every file write, delete, zip and start/stop is recorded in the operation log (admin → logs).
- Reverse-proxy the panel over HTTPS (see `README-minefield.md`); never expose the daemon port.
