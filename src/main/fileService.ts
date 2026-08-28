import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { ConflictChoice, MoveConflict, MoveResult, OperationRecord, PathInfo } from '../shared/types'

type UndoEntry = { from: string; to: string; kind: 'file' | 'directory' }
const undoStack: UndoEntry[] = []

export function safeFolderName(name: string): string {
  const cleaned = name.trim().replace(/[<>:"/\\|?*\u0000-\u001F]/g, '').replace(/[. ]+$/g, '')
  if (!cleaned || cleaned === '.' || cleaned === '..') throw new Error('文件夹名称无效')
  return cleaned.slice(0, 120)
}

export function nextAvailablePath(targetPath: string, occupied: Set<string> = new Set()): string {
  const parsed = path.parse(targetPath)
  let index = 1
  let candidate = targetPath
  while (occupied.has(candidate.toLowerCase())) {
    candidate = path.join(parsed.dir, `${parsed.name} (${index++})${parsed.ext}`)
  }
  return candidate
}

async function exists(candidate: string): Promise<boolean> {
  try { await fs.access(candidate); return true } catch { return false }
}

async function uniquePath(targetPath: string): Promise<string> {
  const parsed = path.parse(targetPath)
  let index = 1
  let candidate = targetPath
  while (await exists(candidate)) candidate = path.join(parsed.dir, `${parsed.name} (${index++})${parsed.ext}`)
  return candidate
}

export async function inspectPath(inputPath: string): Promise<PathInfo> {
  const absolute = path.resolve(inputPath)
  try {
    const stat = await fs.stat(absolute)
    const directory = stat.isDirectory()
    let fileCount = 0
    let folderCount = 0
    if (directory) {
      try {
        const entries = await fs.readdir(absolute, { withFileTypes: true })
        fileCount = entries.filter((entry) => entry.isFile()).length
        folderCount = entries.filter((entry) => entry.isDirectory()).length
      } catch { /* permission denied */ }
    }
    return {
      path: absolute,
      name: path.basename(absolute),
      kind: directory ? 'directory' : stat.isFile() ? 'file' : 'missing',
      extension: directory ? '' : path.extname(absolute).toLowerCase(),
      size: directory ? 0 : stat.size,
      modifiedAt: stat.mtimeMs,
      fileCount,
      folderCount
    }
  } catch {
    return { path: absolute, name: path.basename(absolute), kind: 'missing', extension: '', size: 0, modifiedAt: 0, fileCount: 0, folderCount: 0 }
  }
}

export async function createDirectory(parentPath: string, name: string): Promise<PathInfo> {
  const parent = path.resolve(parentPath)
  const parentStat = await fs.stat(parent)
  if (!parentStat.isDirectory()) throw new Error('所选位置不是文件夹')
  const destination = path.join(parent, safeFolderName(name))
  if (path.dirname(destination) !== parent) throw new Error('目录路径无效')
  try {
    await fs.mkdir(destination, { recursive: false })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    const existing = await inspectPath(destination)
    if (existing.kind === 'directory') return existing
    throw new Error('目标位置已经存在同名文件')
  }
  return inspectPath(destination)
}

export async function checkMoveConflicts(sourcePaths: string[], targetDir: string): Promise<MoveConflict[]> {
  const target = path.resolve(targetDir)
  const stat = await fs.stat(target)
  if (!stat.isDirectory()) throw new Error('目标不是文件夹')
  const conflicts: MoveConflict[] = []
  for (const sourcePath of sourcePaths) {
    const source = path.resolve(sourcePath)
    const sourceStat = await fs.stat(source)
    if (!sourceStat.isFile()) throw new Error('只能移动文件')
    const destination = path.join(target, path.basename(source))
    if (source.toLowerCase() === destination.toLowerCase()) throw new Error('文件已经位于目标目录')
    if (await exists(destination)) conflicts.push({ sourcePath: source, targetPath: destination, name: path.basename(source) })
  }
  return conflicts
}

async function moveOne(source: string, destination: string, kind: 'file' | 'directory' = 'file'): Promise<void> {
  try {
    await fs.rename(source, destination)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'EXDEV') throw error
    if (kind === 'file') await fs.copyFile(source, destination, fs.constants.COPYFILE_EXCL)
    else await fs.cp(source, destination, { recursive: true, errorOnExist: true, force: false })
    try { kind === 'file' ? await fs.unlink(source) : await fs.rm(source, { recursive: true }) } catch (unlinkError) {
      if (kind === 'file') await fs.unlink(destination).catch(() => undefined)
      else await fs.rm(destination, { recursive: true, force: true }).catch(() => undefined)
      throw unlinkError
    }
  }
}

export async function moveFiles(sourcePaths: string[], targetDir: string, choices: Record<string, ConflictChoice>, _context?: { workspaceId?: string; entityId?: string }): Promise<MoveResult[]> {
  const target = path.resolve(targetDir)
  const targetStat = await fs.stat(target)
  if (!targetStat.isDirectory()) throw new Error('目标不是文件夹')
  const results: MoveResult[] = []

  for (const rawSource of sourcePaths) {
    const source = path.resolve(rawSource)
    try {
      const sourceStat = await fs.stat(source)
      if (!sourceStat.isFile()) throw new Error('只能移动普通文件')
      let destination = path.join(target, path.basename(source))
      if (source.toLowerCase() === destination.toLowerCase()) throw new Error('文件已经位于目标目录')
      if (await exists(destination)) {
        const choice = choices[source] ?? 'skip'
        if (choice === 'skip') { results.push({ sourcePath: source, status: 'skipped' }); continue }
        if (choice === 'rename') destination = await uniquePath(destination)
        if (choice === 'overwrite') await fs.rm(destination, { force: true })
      }
      await moveOne(source, destination)
      undoStack.push({ from: source, to: destination, kind: 'file' })
      results.push({ sourcePath: source, targetPath: destination, status: 'moved' })
    } catch (error) {
      results.push({ sourcePath: source, status: 'failed', error: error instanceof Error ? error.message : '移动失败' })
    }
  }
  return results
}

export async function moveDirectory(sourcePath: string, targetParent: string, _context?: { workspaceId?: string; entityId?: string }): Promise<PathInfo> {
  const source = path.resolve(sourcePath)
  const parent = path.resolve(targetParent)
  const [sourceStat, parentStat] = await Promise.all([fs.stat(source), fs.stat(parent)])
  if (!sourceStat.isDirectory() || !parentStat.isDirectory()) throw new Error('源路径和目标路径必须都是文件夹')
  const relativeToSource = path.relative(source, parent)
  if (!relativeToSource || (!relativeToSource.startsWith('..') && !path.isAbsolute(relativeToSource))) throw new Error('不能把文件夹移动到自身内部')
  let destination = path.join(parent, path.basename(source))
  if (destination.toLowerCase() === source.toLowerCase()) throw new Error('文件夹已经位于该大大模块中')
  if (await exists(destination)) destination = await uniquePath(destination)
  await moveOne(source, destination, 'directory')
  undoStack.push({ from: source, to: destination, kind: 'directory' })
  return inspectPath(destination)
}

export async function undoLast(): Promise<MoveResult | { conflict: MoveConflict } | null> {
  const entry = undoStack.at(-1)
  if (!entry) return null
  if (!(await exists(entry.to))) { undoStack.pop(); return { sourcePath: entry.to, status: 'failed', error: '文件已不在移动后的路径' } }
  if (await exists(entry.from)) return { conflict: { sourcePath: entry.to, targetPath: entry.from, name: path.basename(entry.from) } }
  try {
    await moveOne(entry.to, entry.from, entry.kind)
    undoStack.pop()
    return { sourcePath: entry.to, targetPath: entry.from, status: 'moved' }
  } catch (error) {
    return { sourcePath: entry.to, status: 'failed', error: error instanceof Error ? error.message : '撤销失败' }
  }
}

export async function restoreOperation(operation: OperationRecord): Promise<MoveResult | { conflict: MoveConflict }> {
  if (!operation.to) return { sourcePath: operation.from, status: 'failed', error: '历史记录缺少目标路径，无法撤销' }
  const from = path.resolve(operation.from)
  const to = path.resolve(operation.to)
  if (!(await exists(to))) return { sourcePath: to, status: 'failed', error: '移动后的路径不存在，无法撤销' }
  // A persisted history entry is only safe to undo when the object currently
  // at the destination still matches the one that was moved.  Size and mtime
  // form a lightweight fingerprint and avoid silently moving a replacement
  // file that happens to have the same name.
  if (operation.kind === 'file' && (operation.sourceSize !== undefined || operation.sourceModifiedAt !== undefined)) {
    const current = await inspectPath(to)
    if (current.kind !== 'file' || (operation.sourceSize !== undefined && current.size !== operation.sourceSize) || (operation.sourceModifiedAt !== undefined && Math.abs(current.modifiedAt - operation.sourceModifiedAt) > 2)) {
      return { sourcePath: to, status: 'failed', error: '目标文件已变化，已停止撤销以保护数据' }
    }
  }
  if (await exists(from)) return { conflict: { sourcePath: to, targetPath: from, name: path.basename(from) } }
  try {
    await moveOne(to, from, operation.kind)
    return { sourcePath: to, targetPath: from, status: 'moved' }
  } catch (error) { return { sourcePath: to, status: 'failed', error: error instanceof Error ? error.message : '撤销失败' } }
}
