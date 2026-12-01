/**
 * File-backed memory store: one folder per memory item, named after the item's
 * title, holding one Markdown file with JSON front matter.
 *
 *   ~/.dsh/memory-bank/<title>/memory.md
 *   ---
 *   {"id":"…","kind":"note","tags":["…"],…}
 *   ---
 *   markdown body
 *
 * Reads are served from an in-memory cache (prompt sections must be sync);
 * writes are atomic and update the cache; a directory watcher reloads external
 * edits, and every tool/page call refreshes first so hand edits are picked up.
 */
import { mkdir, readFile, writeFile, readdir, rm, rename, stat } from 'node:fs/promises'
import { watch } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash, randomUUID } from 'node:crypto'

const LIMITS = { title: 200, content: 20000, tags: 20, tag: 40, list: 200 }
const FILE = 'memory.md'
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/** Root of the bank; DSH_HOME wins so profiles stay together. */
export function memoryRoot() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(home, 'memory-bank')
}

/** Legacy JSON domain directory, used only for the one-time migration. */
export function legacyEntriesDir() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(home, 'storages', 'dsh_memory_bank', 'entries')
}

/** Persisted panel settings (chosen consolidation model + extra prompt). */
export function settingsPath() {
  return path.join(memoryRoot(), 'settings.json')
}

export async function loadSettings() {
  try {
    const value = JSON.parse(await readFile(settingsPath(), 'utf8'))
    return value !== null && typeof value === 'object' ? value : {}
  } catch {
    return {}
  }
}

export async function saveSettings(value) {
  await mkdir(memoryRoot(), { recursive: true })
  await writeFile(settingsPath(), `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

/** Filesystem-safe folder name from a title. */
export function folderName(title) {
  let name = String(title ?? '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
  if (name.length === 0) name = 'memory'
  if (RESERVED.test(name)) name = `_${name}`
  if (name.length > 80) name = name.slice(0, 80).replace(/[. ]+$/g, '')
  return name
}

function clip(text, max) {
  return text.length > max ? text.slice(0, max) : text
}

function invalid(message) {
  const error = new Error(message)
  error.code = 'invalid'
  return error
}

function normalizeTags(value) {
  if (!Array.isArray(value)) return []
  const tags = []
  for (const raw of value) {
    if (typeof raw !== 'string') continue
    const tag = raw.trim()
    if (tag.length === 0 || tag.length > LIMITS.tag || tags.includes(tag)) continue
    tags.push(tag)
    if (tags.length >= LIMITS.tags) break
  }
  return tags
}

/** Validate and normalize one record; throws on unusable input. */
function normalizeEntry(raw, folder) {
  const fallbackId = `dir-${createHash('sha1').update(String(folder ?? '')).digest('hex').slice(0, 24)}`
  const id = typeof raw?.id === 'string' && raw.id.length > 0 ? raw.id : fallbackId
  const title = clip(String(raw?.title ?? folder ?? 'Memory').replace(/\s+/g, ' ').trim() || 'Memory', LIMITS.title)
  const content = clip(String(raw?.content ?? ''), LIMITS.content)
  if (content.trim().length === 0) return null
  const now = new Date().toISOString()
  return {
    id,
    title,
    content,
    tags: normalizeTags(raw?.tags),
    source: raw?.source === 'human' ? 'human' : 'ai',
    pinned: raw?.pinned === true,
    kind: raw?.kind === 'summary' ? 'summary' : raw?.kind === 'digest' ? 'digest' : 'note',
    locked: raw?.locked === true,
    sessionId: typeof raw?.sessionId === 'string' && raw.sessionId.length > 0 ? raw.sessionId : null,
    sourceSeq: Number.isSafeInteger(raw?.sourceSeq) ? raw.sourceSeq : null,
    createdAt: typeof raw?.createdAt === 'string' && raw.createdAt.length > 0 ? raw.createdAt : now,
    updatedAt: typeof raw?.updatedAt === 'string' && raw.updatedAt.length > 0 ? raw.updatedAt : now,
  }
}

function serialize(entry) {
  const meta = {
    id: entry.id,
    title: entry.title,
    tags: entry.tags,
    source: entry.source,
    pinned: entry.pinned,
    kind: entry.kind,
    locked: entry.locked,
    sessionId: entry.sessionId,
    sourceSeq: entry.sourceSeq,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  }
  return `---\n${JSON.stringify(meta)}\n---\n${entry.content}\n`
}

function parse(text, folder) {
  const source = String(text ?? '')
  if (source.startsWith('---')) {
    const firstBreak = source.indexOf('\n')
    const close = source.indexOf('\n---', firstBreak + 1)
    if (firstBreak !== -1 && close !== -1) {
      const metaText = source.slice(firstBreak + 1, close).trim()
      const body = source.slice(close + 4).replace(/^\r?\n/, '').replace(/\n+$/, '')
      let meta = {}
      try {
        meta = JSON.parse(metaText)
      } catch {
        meta = {}
      }
      return normalizeEntry({ ...meta, content: body }, folder)
    }
  }
  // Hand-written file without front matter: keep the body, derive a stable id.
  return normalizeEntry({ title: folder, content: source }, folder)
}

export function createFileStore(root, legacyDir, onChange = () => {}) {
  const byId = new Map()
  const folderOf = new Map()
  let watcher
  let watchTimer

  const fileIn = (folder) => path.join(root, folder, `${FILE}`)

  function sortedEntries() {
    const rows = [...byId.values()]
    rows.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
      if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1
      return a.id < b.id ? 1 : a.id > b.id ? -1 : 0
    })
    return rows
  }

  async function rescan() {
    let dirents = []
    try {
      dirents = await readdir(root, { withFileTypes: true })
    } catch {
      return
    }
    const nextEntries = new Map()
    const nextFolders = new Map()
    for (const dirent of dirents) {
      if (!dirent.isDirectory()) continue
      let text
      try {
        text = await readFile(fileIn(dirent.name), 'utf8')
      } catch {
        continue
      }
      const entry = parse(text, dirent.name)
      if (entry === null) continue
      // Duplicate ids (copied folders) keep the first one by name order.
      if (nextEntries.has(entry.id)) continue
      nextEntries.set(entry.id, entry)
      nextFolders.set(entry.id, dirent.name)
    }
    byId.clear()
    for (const [id, entry] of nextEntries) byId.set(id, entry)
    folderOf.clear()
    for (const [id, folder] of nextFolders) folderOf.set(id, folder)
  }

  async function migrateLegacy() {
    let files = []
    try {
      files = (await readdir(legacyDir)).filter((name) => name.endsWith('.json'))
    } catch {
      return
    }
    for (const file of files) {
      try {
        const doc = JSON.parse(await readFile(path.join(legacyDir, file), 'utf8'))
        const record = doc?.record ?? doc
        const entry = normalizeEntry(record, file)
        if (entry === null) continue
        await writeEntry(entry)
      } catch {
        /* skip a corrupt legacy record rather than block the bank */
      }
    }
  }

  async function load() {
    await mkdir(root, { recursive: true })
    let empty = true
    try {
      empty = (await readdir(root)).length === 0
    } catch {
      empty = true
    }
    if (empty) await migrateLegacy()
    await rescan()
    startWatch()
  }

  function startWatch() {
    if (watcher !== undefined) return
    try {
      watcher = watch(root, { recursive: true }, () => {
        clearTimeout(watchTimer)
        watchTimer = setTimeout(() => {
          rescan().then(() => onChange()).catch(() => {})
        }, 300)
        watchTimer.unref?.()
      })
    } catch {
      watcher = null
    }
  }

  function close() {
    clearTimeout(watchTimer)
    try {
      watcher?.close()
    } catch {
      /* already closed */
    }
    watcher = undefined
  }

  function takenFolders(exceptId) {
    const taken = new Set()
    for (const [id, folder] of folderOf) {
      if (id === exceptId) continue
      taken.add(folder.toLowerCase())
    }
    return taken
  }

  function chooseFolder(entry) {
    const current = folderOf.get(entry.id)
    const desired = folderName(entry.title)
    if (current !== undefined && current.toLowerCase() === desired.toLowerCase()) return current
    const taken = takenFolders(entry.id)
    if (!taken.has(desired.toLowerCase())) return desired
    const suffixed = `${desired}-${entry.id.slice(0, 6)}`
    return taken.has(suffixed.toLowerCase()) ? `${desired}-${entry.id.slice(0, 12)}` : suffixed
  }

  async function atomicWrite(file, text) {
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
    await writeFile(tmp, text, 'utf8')
    try {
      await rename(tmp, file)
    } catch {
      // Windows refuses rename over an existing file; replace explicitly.
      await rm(file, { force: true })
      await rename(tmp, file)
    }
  }

  async function writeEntry(entry) {
    const folder = chooseFolder(entry)
    const dir = path.join(root, folder)
    await mkdir(dir, { recursive: true })
    await atomicWrite(fileIn(folder), serialize(entry))
    byId.set(entry.id, entry)
    folderOf.set(entry.id, folder)
    onChange()
    return entry
  }

  function requireId(id) {
    const key = typeof id === 'string' ? id.trim() : ''
    if (key.length === 0) throw new Error('memory id must be a non-empty string')
    return key
  }

  function read(id) {
    const key = requireId(id)
    const entry = byId.get(key)
    if (entry === undefined) {
      const error = new Error(`no memory with id ${JSON.stringify(key)}`)
      error.code = 'not-found'
      throw error
    }
    return entry
  }

  function matches(entry, needle) {
    if (needle.length === 0) return true
    return [entry.title, entry.content, entry.tags.join(' ')].join('\n').toLowerCase().includes(needle)
  }

  function list(options = {}) {
    const query = typeof options.query === 'string' ? options.query.trim().toLowerCase() : ''
    const tag = typeof options.tag === 'string' ? options.tag.trim().toLowerCase() : ''
    const limit = Number.isInteger(options.limit) && options.limit > 0 ? Math.min(options.limit, LIMITS.list) : 50
    const kind = options.kind === 'summary' ? 'summary'
      : options.kind === 'digest' ? 'digest'
        : options.kind === 'all' ? 'all'
          : 'note'
    let rows = sortedEntries()
    if (kind !== 'all') rows = rows.filter((entry) => entry.kind === kind)
    if (tag.length > 0) rows = rows.filter((entry) => entry.tags.some((value) => value.toLowerCase() === tag))
    if (query.length > 0) rows = rows.filter((entry) => matches(entry, query))
    return { items: rows.slice(0, limit), total: rows.length, truncated: rows.length > limit }
  }

  async function create(input, source) {
    if (typeof input?.title !== 'string' || input.title.trim().length === 0) throw invalid('title is required')
    if (typeof input?.content !== 'string' || input.content.trim().length === 0) throw invalid('content is required')
    const now = new Date().toISOString()
    const entry = normalizeEntry({
      id: randomUUID(),
      title: input.title,
      content: input.content,
      tags: input.tags,
      source: source === 'human' ? 'human' : 'ai',
      pinned: source === 'human' && input.pinned === true,
      kind: 'note',
      sessionId: null,
      sourceSeq: null,
      createdAt: now,
      updatedAt: now,
    })
    if (entry === null) throw invalid('content is required')
    assertResidentBudget(entry)
    return writeEntry(entry)
  }

  async function update(id, patch, source) {
    const key = requireId(id)
    const current = read(key)
    const next = normalizeEntry({
      ...current,
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.content !== undefined ? { content: patch.content } : {}),
      ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
      ...(source === 'human' && patch.pinned !== undefined ? { pinned: patch.pinned === true } : {}),
      // Editing the body of an auto entry freezes it; pinning alone does not.
      ...(source === 'human' && current.kind !== 'note' &&
      (patch.title !== undefined || patch.content !== undefined || patch.tags !== undefined)
        ? { locked: true }
        : {}),
      source: source === undefined ? current.source : source === 'human' ? 'human' : 'ai',
      updatedAt: new Date().toISOString(),
    })
    if (next === null) throw invalid('content is required')
    assertResidentBudget(next)
    const previousFolder = folderOf.get(key)
    const saved = await writeEntry(next)
    if (previousFolder !== undefined && previousFolder !== folderOf.get(key)) {
      await rm(path.join(root, previousFolder), { recursive: true, force: true }).catch(() => {})
    }
    return saved
  }

  async function remove(id) {
    const key = requireId(id)
    const current = read(key)
    const folder = folderOf.get(key)
    byId.delete(key)
    folderOf.delete(key)
    if (folder !== undefined) await rm(path.join(root, folder), { recursive: true, force: true }).catch(() => {})
    onChange()
    return current
  }

  function pinned() {
    return sortedEntries().filter((entry) => entry.pinned)
  }

  function summaries(sessionId, limit = 4) {
    if (typeof sessionId !== 'string' || sessionId.length === 0) return []
    return sortedEntries()
      .filter((entry) => entry.kind === 'summary' && entry.sessionId === sessionId)
      .slice(0, Math.max(1, limit))
  }

  function recentSummaries(limit = 4) {
    return sortedEntries().filter((entry) => entry.kind === 'summary').slice(0, Math.max(1, limit))
  }

  function latestSummarySeq(sessionId) {
    let latest = 0
    for (const entry of byId.values()) {
      if (entry.kind !== 'summary' || entry.sessionId !== sessionId) continue
      if (Number.isSafeInteger(entry.sourceSeq) && entry.sourceSeq > latest) latest = entry.sourceSeq
    }
    return latest
  }

  function digest() {
    return sortedEntries().find((entry) => entry.kind === 'digest')
  }

  function noteTitles() {
    return new Set(
      sortedEntries()
        .filter((entry) => entry.kind === 'note')
        .map((entry) => entry.title.trim().toLowerCase()),
    )
  }

  async function pruneSummaries(sessionId, keepId) {
    for (const entry of [...byId.values()]) {
      if (entry.kind !== 'summary' || entry.sessionId !== sessionId || entry.id === keepId) continue
      await remove(entry.id).catch(() => {})
    }
  }

  async function upsertSummary(sessionId, input) {
    const existing = summaries(sessionId, 1)[0]
    if (existing !== undefined) {
      const saved = await update(existing.id, {
        title: input.title,
        content: input.content,
        sourceSeq: Number.isSafeInteger(input.sourceSeq) ? input.sourceSeq : existing.sourceSeq,
      }, 'ai')
      await pruneSummaries(sessionId, saved.id)
      return saved
    }
    const created = await createSummary({ ...input, sessionId })
    await pruneSummaries(sessionId, created.id)
    return created
  }

  async function upsertDigest(input) {
    const existing = digest()
    if (existing !== undefined) {
      return update(existing.id, { title: input.title, content: input.content }, 'ai')
    }
    const now = new Date().toISOString()
    const entry = normalizeEntry({
      id: randomUUID(),
      title: input.title,
      content: input.content,
      tags: [],
      source: 'ai',
      pinned: false,
      kind: 'digest',
      sessionId: null,
      sourceSeq: null,
      createdAt: now,
      updatedAt: now,
    })
    if (entry === null) throw new Error('content is required')
    return writeEntry(entry)
  }

  async function createSummary(input) {
    const now = new Date().toISOString()
    const entry = normalizeEntry({
      id: randomUUID(),
      title: input.title,
      content: input.content,
      tags: [],
      source: 'ai',
      pinned: false,
      kind: 'summary',
      sessionId: input.sessionId,
      sourceSeq: Number.isSafeInteger(input.sourceSeq) ? input.sourceSeq : 0,
      createdAt: now,
      updatedAt: now,
    })
    if (entry === null) throw new Error('content is required')
    return writeEntry(entry)
  }

  function assertResidentBudget(candidate) {
    if (!candidate.pinned) return
    const others = sortedEntries().filter((entry) => entry.pinned && entry.id !== candidate.id)
    const incoming = candidate.title.length + candidate.content.length + candidate.tags.join('').length
    const used = others.reduce((sum, entry) => sum + entry.title.length + entry.content.length + entry.tags.join('').length, 0)
    if (used + incoming > 2000) {
      const error = new Error(`always-on memory would exceed its budget: ${used} used + ${incoming} new > 2000 characters`)
      error.code = 'budget'
      error.details = { used, incoming, limit: 2000 }
      throw error
    }
  }

  function snapshot() {
    const rows = sortedEntries()
    return {
      version: 2,
      items: rows,
      resident: {
        limit: 2000,
        used: rows.filter((entry) => entry.pinned)
          .reduce((sum, entry) => sum + entry.title.length + entry.content.length + entry.tags.join('').length, 0),
      },
    }
  }

  return {
    load,
    refresh: rescan,
    close,
    list,
    read,
    create,
    update,
    remove,
    pinned,
    summaries,
    recentSummaries,
    latestSummarySeq,
    digest,
    noteTitles,
    upsertSummary,
    upsertDigest,
    createSummary,
    snapshot,
  }
}
