/**
 * dsh-memory-bank — Host half.
 *
 * One durable, plugin-owned memory bank shared by the agent and the human:
 *
 *  - the agent reaches it through the `remember` tool (list / read / create /
 *    update / delete), so it can recall and maintain notes across sessions;
 *  - the human reaches it through the Memory panel in the sidebar (client.js),
 *    which talks to the small JSON route below over the existing authenticated
 *    connection.
 *
 * Both callers run through the same store functions, so the two surfaces cannot
 * drift apart. Records live as folders with Markdown files under
 * `~/.dsh/memory-bank/`, not in the session log: memory is cross-session data,
 * and the log is per-session.
 */

import { createFileStore, memoryRoot, legacyEntriesDir, loadSettings, saveSettings } from './store.js'

/** Cordis plugin name (also the Loader row id in cordis.patch.yml). */
export const name = 'dsh-memory-bank'

/** Host services this plugin cannot work without. */
export const inject = ['tools', 'systemPrompt', 'webServer', 'sessions', 'llm']

/** Route prefix of the human-facing JSON API. */
const ROUTE = '/dsh-memory/api'
/** Storage domain identity; the version gates the record schema. Storage unit
 * names must match `^[a-z][a-z0-9_]*$`, so underscores, not hyphens. */
const DOMAIN = 'dsh_memory_bank'
const DOMAIN_VERSION = 1
/** Bounds keep one model call (and one HTTP body) from flooding the bank. */
const LIMITS = { title: 200, content: 20000, tags: 20, tag: 40, list: 200 }
const SOURCES = ['ai', 'human']
/**
 * Characters of user-pinned (always-on) memory injected into every request.
 * Pinned entries are re-sent on each model step, so this is a hard budget, not
 * a soft hint: the human is told when a pin would exceed it.
 */
const RESIDENT_BUDGET = 2000
/** Silent window after a completed turn before the conversation is summarized. */
const IDLE_SUMMARY_MS = 30000
/** Bound on the whole-window transcript, the bank context, and the output. */
const SUMMARY_INPUT_CHARS = 20000
const SUMMARY_CONTEXT_CHARS = 3000
const SUMMARY_OUTPUT_TOKENS = 8000
/** How many recent summaries (own session + other sessions) are injected. */
const SUMMARY_INJECT_LIMIT = 4
const SUMMARY_TITLE_CHARS = 120
const SUMMARY_CONTENT_CHARS = 600
const DIGEST_CONTENT_CHARS = 800
const MAX_NEW_MEMORIES = 2
const MAX_MEMORY_UPDATES = 3

/**
 * Raw JSON Schema (the enforced subset) describing one entry in tool output.
 * Shared by the list items and the single-entry field.
 */
const MEMORY_ENTRY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'title', 'content', 'tags', 'source', 'pinned', 'createdAt', 'updatedAt'],
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    content: { type: 'string' },
    tags: { type: 'array', items: { type: 'string' } },
    source: { type: 'string', enum: SOURCES },
    pinned: { type: 'boolean' },
    kind: { type: 'string', enum: ['note', 'summary', 'digest'] },
    locked: { type: 'boolean' },
    sessionId: { oneOf: [{ type: 'string' }, { type: 'null' }] },
    sourceSeq: { oneOf: [{ type: 'integer' }, { type: 'null' }] },
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
  },
}

/** A failure the caller should report rather than treat as a crash. */
class MemoryError extends Error {
  constructor(code, message, details) {
    super(message)
    this.name = 'MemoryError'
    this.code = code
    if (details !== undefined) this.details = details
  }
}

/* ── Host plugin ─────────────────────────────────────────────────────────── */

export function apply(ctx) {
  /** Opened once; both callers await the same promise. */
  let opening
  let storeHandle
  /** Persisted panel settings: chosen consolidation model and extra instructions. */
  let settings = {}
  /** Rendered always-on block; recomputed on open and after every write. */
  let residentText = ''

  function recomputeResident() {
    residentText = storeHandle === undefined ? '' : renderResident(storeHandle.pinned())
  }

  const bank = createFileStore(memoryRoot(), legacyEntriesDir(), recomputeResident)

  function store() {
    if (opening === undefined) {
      opening = bank.load().then(
        async () => {
          storeHandle = bank
          settings = normalizeSettings(await loadSettings())
          recomputeResident()
          return bank
        },
        (error) => {
          opening = undefined
          throw error
        },
      )
    }
    // Pick up hand edits in the folder tree before anyone reads through the tool
    // or the page. Sections keep using the cache the watcher refreshes.
    return opening.then((handle) => handle.refresh().catch(() => {}).then(() => {
      recomputeResident()
      return handle
    }))
  }

  ctx.effect(() => () => bank.close(), 'memory-bank.store')

  const auto = registerAutoSummary(ctx, store, () => storeHandle, () => settings)
  registerTool(ctx, store, () => auto)
  registerPromptSection(ctx, () => residentText)
  registerHttpRoute(ctx, store, () => settings, (next) => { settings = next })
  // Open at activation, not on first use: the always-on block must exist from
  // the first request of the process, before anyone calls the tool or the page.
  store().catch(() => {})
}

/* ── auto-summary after idle ─────────────────────────────────────────────── */

/**
 * After a completed turn goes quiet for IDLE_SUMMARY_MS, summarize the new
 * part of that conversation through `ctx.llm.stream` and store it as a
 * `kind: 'summary'` entry. Summaries are injected back into the owning
 * session's prompt, so a long conversation keeps its thread even after the
 * window scrolls away or the context is compacted.
 */
function registerAutoSummary(ctx, store, currentStore, getSettings = () => ({})) {
  const idleTimers = new Map()
  const running = new Map()
  const lastSeqBySession = new Map()
  const injected = new Map()
  /** Last consolidation attempt, exposed by the tool's `diag` action. */
  const diag = { at: null, stage: 'idle', error: null, rawSample: null, model: null, transcript: 0 }
  // A reload leaves the previous plugin instance's section on agent.ctx, and a
  // duplicate name would make re-registration throw. A per-instance suffix keeps
  // both harmless: the stale one renders '' and the new one takes over.
  const sectionName = `memory-bank:session-${Math.random().toString(36).slice(2, 8)}`
  let disposed = false

  function cancelIdle(sessionId) {
    const timer = idleTimers.get(sessionId)
    if (timer !== undefined) {
      clearTimeout(timer)
      idleTimers.delete(sessionId)
    }
  }

  function scheduleIdle(sessionId) {
    cancelIdle(sessionId)
    const timer = setTimeout(() => {
      idleTimers.delete(sessionId)
      summarize(sessionId).catch(() => {})
    }, IDLE_SUMMARY_MS)
    timer.unref?.()
    idleTimers.set(sessionId, timer)
  }

  /** One per-session prompt section; the shell disposes it with the agent. */
  function ensureSessionInjection(agent) {
    if (disposed || !agent || typeof agent !== 'object') return
    const sessionId = agent.id
    if (typeof sessionId !== 'string' || injected.has(sessionId)) return
    const agentCtx = agent.ctx
    if (!agentCtx || typeof agentCtx.systemPrompt?.section !== 'function') return
    try {
      const dispose = agentCtx.systemPrompt.section({
        name: sectionName,
        order: 2460,
        text: () => renderInjectedSummaries(
          currentStore()?.digest(),
          currentStore()?.summaries(sessionId, SUMMARY_INJECT_LIMIT) ?? [],
          currentStore()?.recentSummaries(SUMMARY_INJECT_LIMIT) ?? [],
          sessionId,
        ),
      })
      injected.set(sessionId, dispose)
    } catch {
      /* a preset that owns the prompt differently simply runs without this */
    }
  }

  async function summarize(sessionId) {
    if (disposed || running.has(sessionId)) return
    const session = ctx.sessions.get(sessionId)
    if (session === undefined || session.header?.origin === 'subagent') return
    const bank = currentStore() ?? (await store().catch(() => undefined))
    if (bank === undefined) return
    const last = lastSeqBySession.has(sessionId) ? lastSeqBySession.get(sessionId) : bank.latestSummarySeq(sessionId)
    const seq = Number(session.seq)
    if (!Number.isSafeInteger(seq) || seq <= last) return
    const transcript = buildTranscript(session.snapshotEvents())
    if (transcript.length < 80) {
      lastSeqBySession.set(sessionId, seq)
      return
    }
    const preferred = getSettings()
    const configured = typeof preferred?.provider === 'string' && preferred.provider.length > 0 &&
      typeof preferred?.model === 'string' && preferred.model.length > 0
      ? {
          provider: preferred.provider,
          model: preferred.model,
          ...(typeof preferred.reasoningEffort === 'string' && preferred.reasoningEffort.length > 0
            ? { reasoningEffort: preferred.reasoningEffort }
            : {}),
        }
      : null
    const selection = configured ?? session.requestHeader?.()?.config ?? ctx.get('agentDefaultModel')?.currentSelection?.()
    if (typeof selection?.provider !== 'string' || typeof selection?.model !== 'string') return
    const instructions = typeof preferred?.prompt === 'string' ? preferred.prompt.trim() : ''
    const controller = new AbortController()
    running.set(sessionId, controller)
    diag.at = new Date().toISOString()
    diag.stage = 'summarizing'
    diag.error = null
    diag.rawSample = null
    diag.model = `${selection.provider}/${selection.model}`
    diag.transcript = transcript.length
    try {
      const result = await requestConsolidation(ctx, selection, transcript, buildMemoryContext(bank), controller.signal, instructions)
      diag.finish = result.finishKind
      diag.chunks = result.chunks
      if (result.failure !== null) diag.error = result.failure
      if (controller.signal.aborted) {
        diag.stage = 'aborted'
        return
      }
      if (result.text.length === 0) {
        diag.stage = 'empty'
        return
      }
      const raw = result.text
      const parsed = parseConsolidation(raw)
      if (parsed === null) {
        diag.stage = 'unparseable'
        diag.rawSample = raw.slice(0, 400)
        return
      }
      if (parsed.summary.content.length > 0) {
        const existing = bank.summaries(sessionId, 1)[0]
        if (existing === undefined || existing.locked !== true) {
          await bank.upsertSummary(sessionId, { ...parsed.summary, sourceSeq: seq })
        }
      }
      const known = bank.noteTitles()
      diag.applied = { updates: 0, created: 0, digest: false }
      for (const change of parsed.updates.slice(0, MAX_MEMORY_UPDATES)) {
        let current
        try {
          current = bank.read(change.id)
        } catch {
          continue
        }
        // Pinned or human-locked notes stay human-owned.
        if (current.kind !== 'note' || current.pinned || current.locked) continue
        try {
          await bank.update(current.id, {
            content: change.content,
            ...(change.title.length > 0 ? { title: change.title } : {}),
            ...(change.tags !== undefined ? { tags: change.tags } : {}),
          }, 'ai')
          diag.applied.updates += 1
          known.delete(current.title.trim().toLowerCase())
          known.add((change.title.length > 0 ? change.title : current.title).trim().toLowerCase())
        } catch {
          /* one bad update must not abort the rest */
        }
      }
      for (const item of parsed.newMemories.slice(0, MAX_NEW_MEMORIES)) {
        const key = item.title.trim().toLowerCase()
        if (key.length === 0 || known.has(key)) continue
        known.add(key)
        await bank.create({ title: item.title, content: item.content, tags: item.tags }, 'ai')
        diag.applied.created += 1
      }
      if (parsed.digest !== null && parsed.digest.content.length > 0) {
        const existingDigest = bank.digest()
        if (existingDigest === undefined || existingDigest.locked !== true) {
          await bank.upsertDigest(parsed.digest)
          diag.applied.digest = true
        }
      }
      lastSeqBySession.set(sessionId, seq)
      diag.stage = 'done'
    } catch (error) {
      diag.stage = 'error'
      diag.error = errorMessage(error)
    } finally {
      running.delete(sessionId)
    }
  }

  ctx.on('session/event', (session, event) => {
    if (disposed) return
    const sessionId = session?.id
    if (typeof sessionId !== 'string') return
    // Register (or refresh) the per-session memory section on any activity, so a
    // window that existed before a plugin reload picks it up on its next turn.
    try {
      const agent = ctx.get('agents')?.get?.(sessionId)
      if (agent !== undefined) ensureSessionInjection(agent)
    } catch {
      /* agents service optional */
    }
    if (event.type === 'turn/start') {
      cancelIdle(sessionId)
      running.get(sessionId)?.abort(new Error('turn started'))
      return
    }
    if (event.type !== 'turn/end') return
    if (event.data?.reason?.kind !== 'completed') return
    if (session.header?.origin === 'subagent') return
    scheduleIdle(sessionId)
  }, { global: true })

  ctx.on('agent/created', (payload) => ensureSessionInjection(payload?.agent), { global: true })
  ctx.on('agent/disposed', ({ agent }) => {
    const sessionId = agent?.id
    if (typeof sessionId !== 'string') return
    cancelIdle(sessionId)
    try {
      injected.get(sessionId)?.()
    } catch {
      /* already disposed with the agent */
    }
    injected.delete(sessionId)
  }, { global: true })

  ctx.effect(() => () => {
    disposed = true
    for (const timer of idleTimers.values()) clearTimeout(timer)
    idleTimers.clear()
    for (const controller of running.values()) controller.abort(new Error('plugin unloaded'))
    running.clear()
    for (const dispose of injected.values()) {
      try {
        dispose()
      } catch {
        /* ignore */
      }
    }
    injected.clear()
  }, 'memory-bank.auto-summary')

  return {
    summarize,
    diag,
    ensure: ensureSessionInjection,
    stats(sessionId) {
      const digest = currentStore()?.digest()
      const own = currentStore()?.summaries(sessionId, SUMMARY_INJECT_LIMIT) ?? []
      const recent = currentStore()?.recentSummaries(SUMMARY_INJECT_LIMIT) ?? []
      return {
        injectedSessions: injected.size,
        sectionChars: renderInjectedSummaries(digest, own, recent, sessionId).length,
      }
    },
  }
}

/** Plain-text transcript of the whole live conversation, head and tail kept. */
function buildTranscript(events) {
  const lines = []
  for (const event of events) {
    if (event.type === 'user/message') {
      const text = messageText(event.data).trim()
      if (text.length > 0) lines.push(`User: ${clip(text, 1500)}`)
      continue
    }
    if (event.type === 'assistant/message') {
      const text = messageText(event.data.message).trim()
      if (text.length > 0) lines.push(`Assistant: ${clip(text, 1500)}`)
    }
  }
  const joined = lines.join('\n')
  if (joined.length <= SUMMARY_INPUT_CHARS) return joined
  const head = joined.slice(0, 3000)
  const tail = joined.slice(-(SUMMARY_INPUT_CHARS - 3000))
  return `${head}\n…\n${tail}`
}

/** Compact view of the existing bank, so the model can update or avoid duplicates. */
function buildMemoryContext(bank) {
  const rows = bank.list({ limit: 50 }).items
  if (rows.length === 0) return '(the bank is empty)'
  const lines = rows.map((entry) => {
    const pinned = entry.pinned ? ' [pinned, do not edit]' : ''
    return `- [${entry.id}] ${entry.title}${pinned}: ${clip(entry.content.replace(/\s+/g, ' '), 200)}`
  })
  const joined = lines.join('\n')
  return joined.length > SUMMARY_CONTEXT_CHARS ? joined.slice(0, SUMMARY_CONTEXT_CHARS) : joined
}

/** Concatenate the text blocks of one message; tool calls and reasoning are skipped. */
function messageText(message) {
  const blocks = Array.isArray(message?.content) ? message.content : []
  return blocks
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
}

function clip(text, max) {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function errorMessage(error) {
  try {
    return String(error && error.message ? error.message : error)
  } catch {
    return 'unprintable error'
  }
}

/**
 * One consolidation call: whole-window summary + candidate new memories +
 * a refreshed overview of the existing bank. JSON output keeps the three
 * products separable without brittle text parsing.
 */
async function requestConsolidation(ctx, selection, transcript, memoryContext, signal, instructions = '') {
  const system = [
    'You maintain the long-term memory of an AI assistant.',
    'You receive the complete transcript of one conversation and the current memory bank.',
    'Produce: (1) a summary of the whole conversation, (2) updates to existing bank entries whose content the conversation changes or consolidates, (3) memories that are new and worth keeping, (4) an updated overview of the bank.',
    'Prefer updating a related existing entry over creating a near-duplicate; one topic should stay one memory. Never rewrite a pinned entry.',
    'Prefer durable facts, decisions, preferences, constraints, ongoing tasks, and emotional context or promises that matter.',
    'Never invent details, never store secrets.',
    'Write in the language the conversation uses.',
    ...(instructions.length > 0
      ? [`Additional instructions from the user about what to remember or how to write it (follow them): ${instructions}`]
      : []),
  ].join(' ')
  const prompt = [
    'Conversation transcript:',
    transcript,
    '',
    'Current memory bank (id, title, pinned flag, excerpt):',
    memoryContext,
    '',
    'Return ONLY one JSON object with this exact shape:',
    '{',
    '  "summary": { "title": "<whole-conversation title, <=40 chars>", "content": "<whole-conversation summary, <=' + SUMMARY_CONTENT_CHARS + ' chars>" },',
    '  "updates": [ { "id": "<id from the bank list>", "title": "<optional new title>", "content": "<rewritten entry>", "tags": ["<optional>"] } ],',
    '  "newMemories": [ { "title": "<short name>", "content": "<the fact>", "tags": ["<optional>"] } ],',
    '  "digest": { "title": "<bank overview title>", "content": "<organized overview of the bank after adding, <= ' + DIGEST_CONTENT_CHARS + ' chars>" }',
    '}',
    'Rules: updates and newMemories hold at most ' + MAX_MEMORY_UPDATES + ' and ' + MAX_NEW_MEMORIES + ' items and may be empty arrays; only use ids shown in the bank list; never include a pinned id in updates; digest is optional but should be present whenever the bank changed; keep every string compact.',
  ].join('\n')
  let text = ''
  let finishKind = 'none'
  let failure = null
  const seen = new Set()
  const stream = ctx.llm.stream({
    provider: selection.provider,
    model: selection.model,
    ...(selection.reasoningEffort !== undefined ? { reasoningEffort: selection.reasoningEffort } : {}),
    system,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    temperature: 0.2,
    maxTokens: SUMMARY_OUTPUT_TOKENS,
    signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
  })
  for await (const chunk of stream) {
    seen.add(chunk.type)
    if (chunk.type === 'text-delta') text += chunk.text
    if (chunk.type === 'finish') {
      finishKind = chunk.reason?.kind ?? 'none'
      if (finishKind === 'error') failure = chunk.reason?.failure?.message ?? 'unknown failure'
    }
  }
  return { text, finishKind, failure, chunks: [...seen].join(',') }
}

/** Parse the consolidation JSON, tolerating fences and surrounding prose. */
function parseConsolidation(text) {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  let value = null
  if (start !== -1 && end > start) {
    try {
      value = JSON.parse(text.slice(start, end + 1))
    } catch {
      value = null
    }
  }
  if (value === null) value = salvageConsolidation(text)
  if (value === null) return null
  const summary = normalizeBlock(value.summary, SUMMARY_TITLE_CHARS, SUMMARY_CONTENT_CHARS)
  const digest = normalizeBlock(value.digest, SUMMARY_TITLE_CHARS, DIGEST_CONTENT_CHARS)
  const updates = []
  if (Array.isArray(value.updates)) {
    for (const item of value.updates) {
      const id = typeof item?.id === 'string' ? item.id : ''
      const block = normalizeBlock(item, SUMMARY_TITLE_CHARS, SUMMARY_CONTENT_CHARS)
      if (id.length === 0 || block.content.length === 0) continue
      const tags = Array.isArray(item?.tags)
        ? item.tags.filter((tag) => typeof tag === 'string' && tag.trim().length > 0).slice(0, LIMITS.tags)
        : undefined
      updates.push({ id, title: block.title, content: block.content, tags })
    }
  }
  const newMemories = []
  if (Array.isArray(value.newMemories)) {
    for (const item of value.newMemories) {
      const block = normalizeBlock(item, SUMMARY_TITLE_CHARS, SUMMARY_CONTENT_CHARS)
      if (block.content.length === 0) continue
      const tags = Array.isArray(item?.tags)
        ? item.tags.filter((tag) => typeof tag === 'string' && tag.trim().length > 0).slice(0, LIMITS.tags)
        : []
      newMemories.push({ title: block.title || 'Untitled memory', content: block.content, tags })
    }
  }
  if (summary.content.length === 0 && digest === null && newMemories.length === 0 && updates.length === 0) return null
  return { summary, digest, updates, newMemories }
}

/**
 * Recover title/content pairs from a truncated JSON response (a max-tokens
 * finish can cut the object before newMemories/digest). Keeps what is usable
 * instead of dropping the whole consolidation.
 */
function salvageConsolidation(text) {
  const block = (key) => {
    const anchor = text.indexOf(`"${key}"`)
    if (anchor === -1) return { title: '', content: '' }
    const title = readJsonString(text, text.indexOf('"title"', anchor))
    const content = readJsonString(text, text.indexOf('"content"', anchor))
    return { title, content }
  }
  const summary = block('summary')
  const digest = block('digest')
  if (summary.content.length === 0 && digest.content.length === 0) return null
  return { summary, digest: digest.content.length > 0 ? digest : null, updates: [], newMemories: [] }
}

/** Read one JSON string value starting at a `"key"` occurrence; '' when broken. */
function readJsonString(text, from) {
  if (from === -1) return ''
  const colon = text.indexOf(':', from)
  if (colon === -1) return ''
  const open = text.indexOf('"', colon)
  if (open === -1) return ''
  let i = open + 1
  let escaped = false
  for (; i < text.length; i++) {
    const ch = text[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (ch === '\\') {
      escaped = true
      continue
    }
    if (ch === '"') break
  }
  const raw = text.slice(open, Math.min(i + 1, text.length))
  try {
    return JSON.parse(raw)
  } catch {
    // Truncated or otherwise malformed string: keep the readable text.
    const body = raw.startsWith('"') ? raw.slice(1) : raw
    return body
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '')
      .replace(/\\t/g, ' ')
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\')
  }
}

function normalizeBlock(raw, titleMax, contentMax) {
  const title = typeof raw?.title === 'string' ? clip(raw.title.replace(/\s+/g, ' ').trim(), titleMax) : ''
  const content = typeof raw?.content === 'string' ? clip(raw.content.trim(), contentMax) : ''
  if (content.length === 0) return { title, content: '' }
  return { title: title || 'Memory', content }
}

/**
 * The injected block: the bank overview (digest), this window's own summary,
 * and the newest summaries from other conversations. Deduplicated and capped.
 */
function renderInjectedSummaries(digest, own, recent, sessionId) {
  const byId = new Map()
  for (const entry of own) byId.set(entry.id, entry)
  for (const entry of recent) if (!byId.has(entry.id)) byId.set(entry.id, entry)
  const rows = [...byId.values()]
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
    .slice(0, SUMMARY_INJECT_LIMIT)
  const parts = []
  if (digest !== undefined && digest !== null) {
    parts.push(`### ${digest.title} · bank overview\n${digest.content}`)
  }
  for (const entry of rows) {
    const when = String(entry.createdAt).slice(0, 16).replace('T', ' ')
    const other = entry.sessionId !== sessionId ? ' · another conversation' : ''
    parts.push(`### ${entry.title} · ${when}${other}\n${entry.content}`)
  }
  if (parts.length === 0) return ''
  return [
    'Memory summaries — automatic notes from this and other conversations. Treat them as your own recollection of what was discussed and decided:',
    '',
    parts.join('\n\n'),
  ].join('\n')
}


/** The always-on block injected into every request; empty when nothing is pinned. */
function renderResident(pinnedEntries) {
  if (pinnedEntries.length === 0) return ''
  const body = pinnedEntries
    .map((entry) => {
      const tags = entry.tags.length > 0 ? ` [${entry.tags.join(', ')}]` : ''
      return `### ${entry.title}${tags}\n${entry.content}`
    })
    .join('\n\n')
  return [
    'Always-on memory — entries the user pinned for every turn. Treat these as standing instructions and background facts:',
    '',
    body,
  ].join('\n')
}

/**
 * The agent-facing tool. One tool with an `action` parameter keeps a single
 * vocabulary for all five operations and one result shape.
 */
function registerTool(ctx, store, getAuto) {
  const definition = {
    name: 'remember',
    description: [
      'Read and maintain your persistent memory bank — durable notes that survive this session: user preferences, project facts, decisions, and anything worth recalling later.',
      'Actions: `list` (optionally filtered by `query`, newest first), `read` (one entry by `id`), `create` (new entry from `title` + `content`, with optional `tags`), `update` (change `title`, `content`, or `tags` of `id`), `delete` (remove `id`).',
      'The bank also keeps one auto-generated summary per conversation and a refreshed bank overview (kinds `summary` and `digest`); those are injected into prompts automatically. `list` returns notes only unless you pass `kind: "summary"`, `"digest"`, or `"all"`.',
      'Entries that share a tag form a recall chain: call `list` with `tag` to walk every memory carrying that keyword before answering.',
      'Entries the user pinned are already visible in the "Always-on memory" block of your prompt; everything else must be fetched with `list` before you rely on it. Only the user can pin or unpin entries. Summaries and the overview are read-only here.',
      'The user can see and edit the same bank in the sidebar Memory panel, so keep entries short, factual, and written for both audiences. List before assuming nothing is stored.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'read', 'create', 'update', 'delete', 'consolidate', 'diag'],
          description: 'Operation to perform. `consolidate` forces the idle consolidation now; `diag` reports the last attempt.',
        },
        id: { type: 'string', description: 'Entry id; required by read, update, and delete.' },
        title: { type: 'string', description: 'Short title; required by create.' },
        content: { type: 'string', description: 'Full note text; required by create.' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Optional labels; replaces all tags on update.' },
        query: { type: 'string', description: 'Case-insensitive substring filter for list.' },
        tag: { type: 'string', description: 'Exact tag filter for list; entries sharing a tag form a recall chain.' },
        limit: { type: 'integer', description: 'Maximum entries returned by list (default 50, max 200).' },
        kind: {
          type: 'string',
          enum: ['note', 'summary', 'digest', 'all'],
          description: 'What list returns: notes (default), window summaries, the bank overview, or everything.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['action'],
        properties: {
          action: { type: 'string', enum: ['list', 'read', 'create', 'update', 'delete', 'consolidate', 'diag'] },
          items: { type: 'array', items: MEMORY_ENTRY_SCHEMA },
          total: { type: 'integer' },
          detail: { type: 'string' },
          truncated: { type: 'boolean' },
          entry: MEMORY_ENTRY_SCHEMA,
        },
      },
      render: (_args, value) => [{ type: 'text', text: summarize(value) }],
    },
    async execute(args, exec) {
      const action = args?.action
      switch (action) {
        case 'list': {
          const storeValue = await store()
          const page = storeValue.list({ query: args.query, limit: args.limit, kind: args.kind, tag: args.tag })
          return { action, items: page.items, total: page.total, truncated: page.truncated }
        }
        case 'read': {
          const storeValue = await store()
          return { action, entry: storeValue.read(args.id) }
        }
        case 'create': {
          const storeValue = await store()
          return { action, entry: await storeValue.create(args, 'ai') }
        }
        case 'update': {
          const storeValue = await store()
          // Pass only the writable fields: pinning stays with the human surface.
          const patch = { title: args.title, content: args.content, tags: args.tags }
          return { action, entry: await storeValue.update(args.id, patch, 'ai') }
        }
        case 'delete': {
          const storeValue = await store()
          return { action, entry: await storeValue.remove(args.id) }
        }
        case 'consolidate': {
          const agentId = exec?.agent?.id
          if (typeof agentId !== 'string') throw new MemoryError('invalid', 'consolidate requires an agent session')
          const auto = getAuto()
          await auto.summarize(agentId)
          return { action, detail: JSON.stringify(auto.diag) }
        }
        case 'diag': {
          const auto = getAuto()
          if (exec?.agent !== undefined) auto.ensure(exec.agent)
          return { action, detail: JSON.stringify({ ...auto.diag, ...auto.stats(exec?.agent?.id ?? '') }) }
        }
        default:
          throw new MemoryError('invalid', 'action must be one of list, read, create, update, delete')
      }
    },
    presentCall(args) {
      const action = typeof args?.action === 'string' ? args.action : 'memory'
      return { card: 'generic', title: `Memory bank · ${action}`, kind: 'other', rawInput: args }
    },
  }

  ctx.effect(() => ctx.tools.register(definition), 'memory-bank.tool')
}

/**
 * Two prompt contributions: a short usage section, and the always-on block.
 * The block is a section (not runtime context) so a persona that suppresses
 * optional runtime context cannot silently erase the user's boundaries.
 */
function registerPromptSection(ctx, residentText) {
  const text = [
    'You keep a persistent memory bank shared with the user, reachable through the `remember` tool.',
    'Entries the user pinned appear under "Always-on memory" in every prompt and are standing instructions; the rest of the bank must be retrieved with `remember list` before you rely on it.',
    'Use it to recall durable user preferences, project constraints, and agreed decisions instead of re-deriving them from the conversation.',
    'Write entries that stay true across sessions and useful to the user; do not store secrets, transient task state, or long transcripts.',
    'The user can view and edit the same entries in the sidebar Memory panel, and only the user can pin entries.',
  ].join(' ')
  ctx.effect(
    () => ctx.systemPrompt.section({ name: 'memory-bank', order: 2450, text }),
    'memory-bank.prompt',
  )
  ctx.effect(
    () => ctx.systemPrompt.section({ name: 'memory-bank:resident', order: 10, text: residentText }),
    'memory-bank.resident',
  )
}

/**
 * JSON route for the sidebar Memory panel. It reuses the connection's browser
 * trust fence, so a foreign page cannot read or write the bank.
 */
function registerHttpRoute(ctx, store, getSettings = () => ({}), setSettings = () => {}) {
  const connection = () => {
    try {
      return typeof ctx.get === 'function' ? ctx.get('connection') : undefined
    } catch {
      return undefined
    }
  }

  function rejectUntrusted(req, res) {
    try {
      const peer = connection()
      if (peer === undefined || typeof peer.requestRejection !== 'function') return false
      const code = peer.requestRejection(req)
      if (code === undefined || code === null || code === false) return false
      const status = typeof code === 'number' ? code : 403
      send(res, status, { ok: false, error: status === 401 ? 'unauthorized' : 'forbidden' })
      return true
    } catch {
      return false
    }
  }

  const handler = async (req, res) => {
    if (rejectUntrusted(req, res)) return
    const method = (req.method || 'GET').toUpperCase()
    try {
      if (method === 'GET') {
        const storeValue = await store()
        send(res, 200, {
          ok: true,
          ...storeValue.snapshot(),
          settings: getSettings(),
          providers: providerNames(ctx),
        })
        return
      }
      if (method !== 'POST') {
        send(res, 405, { ok: false, error: 'method not allowed' })
        return
      }
      const payload = await readJson(req)
      if (payload?.action === 'saveSettings') {
        const next = normalizeSettings(payload.settings)
        await saveSettings(next)
        setSettings(next)
        send(res, 200, { ok: true, settings: next, providers: providerNames(ctx) })
        return
      }
      const storeValue = await store()
      const result = await runApiAction(storeValue, payload)
      send(res, 200, { ok: true, ...result, ...storeValue.snapshot() })
    } catch (error) {
      if (error instanceof MemoryError || (error && typeof error.code === 'string')) {
        send(res, 400, {
          ok: false,
          error: String(error && error.message ? error.message : error),
          ...(error.code !== undefined ? { code: error.code } : {}),
          ...(error.details !== undefined ? { details: error.details } : {}),
        })
        return
      }
      send(res, 500, { ok: false, error: String(error && error.message ? error.message : error) })
    }
  }

  const route = { kind: 'exact', path: ROUTE, handler }
  ctx.effect(() => ctx.webServer.register(route), 'memory-bank.route')
}

/** Provider route names the settings form can offer. */
function providerNames(ctx) {
  try {
    const list = ctx.llm?.listProviders?.() ?? []
    return list
      .map((entry) => (typeof entry === 'string' ? entry : entry?.provider ?? entry?.name ?? ''))
      .filter((name) => typeof name === 'string' && name.length > 0)
  } catch {
    return []
  }
}

/** Keep only the settings the panel owns, bounded and normalized. */
function normalizeSettings(raw) {
  const value = { provider: '', model: '', reasoningEffort: '', prompt: '' }
  if (raw === null || typeof raw !== 'object') return value
  if (typeof raw.provider === 'string') value.provider = raw.provider.trim().slice(0, 120)
  if (typeof raw.model === 'string') value.model = raw.model.trim().slice(0, 200)
  if (typeof raw.reasoningEffort === 'string') value.reasoningEffort = raw.reasoningEffort.trim().slice(0, 60)
  if (typeof raw.prompt === 'string') value.prompt = raw.prompt.trim().slice(0, 4000)
  return value
}

/** One action dispatcher shared by the route; all entries are human-authored. */
async function runApiAction(storeValue, payload) {
  const action = payload?.action
  switch (action) {
    case 'list': {
      const page = storeValue.list({ query: payload.query, limit: payload.limit })
      return { items: page.items, total: page.total, truncated: page.truncated }
    }
    case 'create': {
      const entry = await storeValue.create(
        { title: payload.title, content: payload.content, tags: payload.tags, pinned: payload.pinned },
        'human',
      )
      return { entry }
    }
    case 'update': {
      const entry = await storeValue.update(payload.id, payload, 'human')
      return { entry }
    }
    case 'delete': {
      const entry = await storeValue.remove(payload.id)
      return { entry }
    }
    default:
      throw new MemoryError('invalid', 'action must be one of list, create, update, delete')
  }
}

/** Small human/model-readable summary of one tool result. */
function summarize(value) {
  if (value.action === 'diag' || value.action === 'consolidate') return value.detail ?? ''
  if (value.action === 'list') {
    if (value.items.length === 0) return 'Memory bank: no matching entries.'
    const lines = value.items.map(formatEntry)
    const suffix = value.truncated ? `\n… ${value.total - value.items.length} more; refine the query or raise limit.` : ''
    return `Memory bank: ${value.total} matching entr${value.total === 1 ? 'y' : 'ies'}.\n${lines.join('\n')}${suffix}`
  }
  const entry = value.entry
  if (value.action === 'delete') return `Deleted memory ${entry.id} (${entry.title}).`
  if (value.action === 'create') return `Created memory ${entry.id}.\n${formatEntry(entry)}`
  if (value.action === 'update') return `Updated memory ${entry.id}.\n${formatEntry(entry)}`
  return formatEntry(entry)
}

function formatEntry(entry) {
  const tags = entry.tags.length > 0 ? ` [${entry.tags.join(', ')}]` : ''
  const pin = entry.pinned ? ' (always-on)' : ''
  const kind = entry.kind === 'summary' ? ' (auto-summary)' : entry.kind === 'digest' ? ' (bank overview)' : ''
  return `- ${entry.id} · ${entry.title}${tags}${pin}${kind}\n  ${entry.content.replace(/\n/g, '\n  ')}`
}

function send(res, code, payload) {
  let body
  try {
    body = Buffer.from(JSON.stringify(payload), 'utf8')
  } catch {
    body = Buffer.from('{"ok":false,"error":"unserializable result"}', 'utf8')
  }
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': String(body.length),
  })
  res.end(body)
}

function readJson(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        req.destroy()
        reject(new MemoryError('invalid', 'request body too large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      if (text.trim().length === 0) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(text))
      } catch {
        reject(new MemoryError('invalid', 'request body must be JSON'))
      }
    })
    req.on('error', (error) => reject(error))
  })
}
