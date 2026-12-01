# dsh-memory-bank

A durable memory bank for [DeepSeek Harness](https://github.com/deepseek-ai) (DSH), shared by the agent and the human.

The agent reads and maintains it through a `remember` tool. You manage the same bank from the **Memory** panel in the sidebar. Entries are folders of Markdown files you can edit by hand. A small set of pinned entries is injected into every request; on top of that, an idle conversation consolidates itself into summaries that are injected into new and existing windows.

```
Agent ── remember tool ──┐
                         ├── folder store ── ~/.dsh/memory-bank/<title>/memory.md
Human ── sidebar panel ──┘
```

## Features

- **One bank, two callers.** The agent's tool and the sidebar panel go through the same store methods, so the two surfaces cannot drift.
- **Folders, not a database.** One folder per entry, named after its title, holding one `memory.md` with JSON front matter and a Markdown body. You can read, back up, and edit the bank with any editor.
- **Always-on entries.** Pin identity, boundaries, or hard preferences; they are re-rendered into the system prompt on every model step (2000-character budget).
- **Automatic consolidation.** After a completed turn goes quiet for 30 seconds, the conversation is consolidated into: one summary for that window (updated in place), one bank overview, up to 3 rewrites of existing notes, and up to 2 genuinely new notes.
- **Cross-window recall.** Every window receives the bank overview, its own summary, and the newest summaries of other conversations — deduplicated, capped at 4.
- **Tag chains.** Entries sharing a tag form a recall chain; the agent can fetch the whole chain with `remember list { tag }` (the data layer for the future star-map view).
- **Human control.** Only the panel can pin/unpin. Editing an auto entry freezes it against the next consolidation. Deleting an auto entry lets the next consolidation rebuild it.
- **Bilingual UI.** English and Chinese, following the DSH locale.
- **Local files, no telemetry.** Records stay on disk; the only network traffic is the model calls DSH already makes (see Privacy).

## Install

Requires DSH with the web surface: the client half registers a `sidebar.panellist` icon and the matching `main` panel.

In DSH's plugin install dialog, paste one of:

```text
github:NamesBlues/dsh-Memory-Bank
```

or the absolute path to a local checkout:

```text
C:\path\to\dsh-Memory-Bank
```

Then click the **Memory** icon in the sidebar. The plugin row id is `memory-bank`; the package name is `dsh-memory-bank`.

To update: reinstall the same spec (or `git pull` and reload the plugin row). The app itself is not modified.

## Usage

### The agent

| Action | Required arguments | Notes |
| --- | --- | --- |
| `list` | — | Optional `query`, exact `tag`, `kind` (`note` default, `summary`, `digest`, `all`), and `limit` (default 50, max 200). Pinned entries sort first. |
| `read` | `id` | Returns one entry. |
| `create` | `title`, `content` | Optional `tags`. |
| `update` | `id` | Any of `title`, `content`, `tags`. The agent cannot pin. |
| `delete` | `id` | Removes one entry. |
| `consolidate` | — | Runs the idle consolidation immediately (debugging). |
| `diag` | — | Reports the last consolidation and current injection state. |

A short prompt section tells every agent that the bank exists, that pinned entries and summaries are already in context, that the rest must be retrieved, and that same-tag entries can be walked as a chain.

### The sidebar panel

Search titles, content, and tags; filter by tag; create, edit, pin/unpin, delete (with confirmation). Summaries, the overview, and notes share one list, collapsed by default, and each row expands with its triangle. The panel polls every 4 seconds, so automatic changes appear while it is open.

### Always-on entries

- Pinned entries are rendered into a `memory-bank:resident` system section placed right after the deployment persona (order 10). It is a **section**, not runtime context, so a persona that suppresses optional runtime context cannot silently erase the user's boundaries.
- Budget: **2000 characters** across all pinned entries; a pin that would exceed it is rejected with the used / incoming numbers.
- Pinning an auto entry does not freeze its body; only editing the body does.

### Automatic consolidation

- Trigger: a `turn/end` with a completed reason, then 30 seconds without a new turn. A new turn cancels the pending run; subagent sessions are skipped.
- One model call, using the conversation's own provider/model, with the latest 20,000 characters of the conversation and excerpts of up to 50 notes (each with its `[id]`).
- Results are applied as: one per-window summary (updated in place, never duplicated), one bank overview (updated in place), up to 3 in-place rewrites of existing notes, up to 2 new notes (deduplicated by title).
- Pinned entries and human-frozen entries are never rewritten. A note keeps its id and folder rename rules when its title changes.
- A failed consolidation never affects the chat. `remember diag` reports the last attempt (stage, model, finish reason, applied counts, injection state).

### Injection

Every agent prompt carries:

| Block | Scope | Cap |
| --- | --- | --- |
| Pinned entries | every window | 2000 characters |
| Bank overview | every window | 1 entry |
| Own window summary | that window | 1 entry |
| Other windows' latest summaries | every window | with the above, 4 entries total |

Each summary is capped at 600 characters. The section name carries a per-instance suffix and is re-registered on any session activity, so reloading the plugin cannot leave a window with a stale, empty section.

### Settings and star map

The panel has three tabs:

- **Memories** — the list, search, tag filters, and the editor.
- **Star map** — a draggable galaxy: one star per memory, positioned from its id so adding a memory adds a star without reshuffling the rest. Drag to pan, `−` / `+` to zoom, `Reset` to recenter. Links to memories sharing a tag appear only while a star is selected; clicking a star opens a small card with its title, tags, and an excerpt. Pinned stars use the brand color.
- **Settings** — the provider, model, and optional reasoning effort used for automatic consolidation (empty means the conversation's own model), plus extra instructions appended to the consolidation prompt (for example “remember more emotional context”). Saved to `~/.dsh/memory-bank/settings.json`.

## Data

One folder per entry, named after its title, containing a single Markdown file with JSON front matter:

```
~/.dsh/memory-bank/<title>/memory.md
```

```markdown
---
{"id":"…","title":"…","tags":["…"],"source":"ai","pinned":false,"kind":"note","locked":false,"sessionId":null,"sourceSeq":null,"createdAt":"…","updatedAt":"…"}
---
The note body, in Markdown.
```

- `kind` is `note`, `summary` (one per conversation), or `digest` (the single bank overview).
- The front matter is one line of JSON; the body is free Markdown, so the bank can be read and edited by hand.
- A duplicate title gets a short id suffix on the folder (`项目状态-4d3c`); the displayed title stays unchanged.
- Windows-illegal characters and reserved names are replaced in the folder name only.
- Editing the title moves the folder, keeping the entry id and body.
- A folder whose `memory.md` has no front matter still loads: the folder name becomes the title and the whole file becomes the body.
- The legacy JSON store (`~/.dsh/storages/dsh_memory_bank/entries/`) is imported once on first start and left untouched as a backup.

Limits: title 200 characters, content 20000, up to 20 tags of 40 characters.

## Privacy and security

- Everything is stored locally under `~/.dsh/memory-bank/`; hand edits are picked up by a directory watcher.
- The plugin makes no outbound requests beyond the model calls DSH already performs. Automatic consolidation sends the recent conversation text and the bank excerpts (titles plus 200 characters per note) to the conversation's own model provider — the same provider that already receives the chat. Nothing is sent anywhere else, and there is no telemetry.
- The sidebar panel talks to the Host over the existing authenticated DSH connection. The route passes the connection's browser trust fence: requests without the browser session are rejected (401), and cross-site or rebound requests are rejected (403).
- The agent cannot read or write the bank over HTTP; it only has the tool, and the tool cannot pin. Pinned and human-frozen entries are excluded from automatic rewrites.
- Entries are notes, not an enforcement mechanism. Do not put credentials in the bank.

## HTTP API

For tooling and debugging only; the sidebar panel is the intended client. All methods require the authenticated browser session.

`GET /dsh-memory/api` → `{ ok, version, items, resident: { limit, used } }`

`POST /dsh-memory/api` with a JSON body:

```json
{ "action": "create", "title": "...", "content": "...", "tags": ["..."], "pinned": false }
{ "action": "update", "id": "...", "title": "...", "content": "...", "tags": ["..."], "pinned": true }
{ "action": "delete", "id": "..." }
{ "action": "list", "query": "...", "limit": 200 }
```

A rejected body carries `code` and, for the budget case, `details: { used, incoming, limit }`.

## Compatibility

- Built and tested against **DSH 0.2.1-rc.5** on Windows; the client half needs the web surface (`dsh.client` platform `web`).
- No build step: `index.js`, `store.js`, and `client.js` are plain ESM / `window.__ModuleLoader__` modules. No `node_modules`, no bundler.
- Node.js >= 20 (uses `node:crypto`, `node:fs` watcher).

## Development

```sh
node --check index.js
node --check store.js
node --check client.js
```

Install the folder as a local bundle, then toggle the plugin row (`include:memory-bank`) to reload it. The bank keeps its data across reloads, and hand edits under `~/.dsh/memory-bank/` are picked up by the directory watcher.

Files:

| File | Purpose |
| --- | --- |
| `index.js` | Host half: tool, prompt sections, auto-consolidation, JSON route. |
| `store.js` | Folder store: `memory.md` read/write, migration, watcher, rename and dedupe. |
| `client.js` | Client half: the sidebar icon (`sidebar.panellist`) and the `main` panel. |
| `cordis.patch.yml` | Inserts the `memory-bank` row. |
| `locale/en.json`, `locale/zh.json` | Plugin Manager title and description. |
| `icon.svg` | Plugin icon. |

## License

MIT. See [LICENSE](LICENSE).

---

## 中文说明

给 DeepSeek Harness 用的长期记忆库，AI 和人都能读写；数据是可手改的 Markdown 文件夹。

- **AI 侧**：`remember` 工具，动作为 `list` / `read` / `create` / `update` / `delete`，另有 `consolidate`（立刻整合）与 `diag`（诊断）；`list` 支持 `query`、精确 `tag`、`kind`。
- **人侧**：侧边栏「记忆库」面板，三个页签——记忆（搜索、按标签筛选、新建、编辑、设为常驻/取消常驻、删除，所有条目默认折叠）、星图（银河视图，拖动平移、缩放，点星看标签并显示同标签连线）、设置（选择整合模型、推理强度与附加提示词）。
- **常驻**：只有人能把条目设为常驻（2000 字符预算），所有条目都显示常驻按钮；pin 不会冻结正文，编辑正文才会。
- **自动整合**：一轮完成且安静 30 秒后跑一次整窗整合——每个窗口一条总结（原地更新）、一条全局总览、最多 3 条改写旧笔记、最多 2 条新笔记；被 pin 或人工冻结的条目不参与改写。失败不影响聊天，`diag` 可查状态。
- **注入**：常驻 + 总览 + 本窗口总结 + 其他窗口最近总结，去重后最多 4 条，每条总结 ≤600 字；新窗口从第一条消息起就能看到。
- **标签链**：同标签的记忆可以一次取出（`list { tag }`），供未来的星图视图使用。
- **数据**：只存在本机 `~/.dsh/memory-bank/`，一条记忆一个文件夹，里面是 `memory.md`（JSON front matter + Markdown 正文），可直接手改；旧 JSON 库首次启动自动迁移并保留备份。
- **隐私**：不联网、不埋点；自动整合只把最近的对话文本和记忆摘录发给当前会话本来就在用的模型服务商，不发给别处。
- **安装**：在 DSH 插件安装框中填 `github:NamesBlues/dsh-Memory-Bank`，或本地目录绝对路径；装好后点侧边栏的记忆库图标。
- **许可**：MIT。
