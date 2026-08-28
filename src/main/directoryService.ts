import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { DirectoryChild, DuplicateGroup, MediaMetadata, PreviewResult } from '../shared/types'
import { inspectPath } from './fileService'

const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.csv', '.json', '.xml', '.html', '.css', '.js', '.ts', '.tsx', '.jsx', '.py', '.java', '.c', '.cpp', '.h', '.log', '.ini', '.yaml', '.yml'])
const IMAGE_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' }
const MEDIA_TYPES: Record<string, string> = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime' }

export async function listDirectoryChildren(directoryPath: string): Promise<DirectoryChild[]> {
  const root = path.resolve(directoryPath)
  const rootStat = await fs.stat(root)
  if (!rootStat.isDirectory()) throw new Error('只能浏览文件夹')
  const entries = (await fs.readdir(root, { withFileTypes: true })).slice(0, 500)
  const result: DirectoryChild[] = []
  for (const entry of entries) {
    const fullPath = path.join(root, entry.name)
    try {
      const stat = await fs.stat(fullPath)
      result.push({ path: fullPath, name: entry.name, kind: entry.isDirectory() ? 'directory' : 'file', extension: entry.isDirectory() ? '' : path.extname(entry.name).toLowerCase(), size: entry.isDirectory() ? 0 : stat.size, modifiedAt: stat.mtimeMs, fileCount: 0, folderCount: 0, hasChildren: entry.isDirectory() ? (await fs.readdir(fullPath)).length > 0 : false })
    } catch { /* item disappeared between readdir and stat */ }
  }
  return result.sort((a, b) => Number(b.kind === 'directory') - Number(a.kind === 'directory') || a.name.localeCompare(b.name, 'zh-CN'))
}

export async function readPreview(inputPath: string): Promise<PreviewResult> {
  const info = await inspectPath(inputPath)
  if (info.kind !== 'file') throw new Error('只能预览文件')
  const extension = info.extension.toLowerCase()
  if (TEXT_EXTENSIONS.has(extension)) {
    const handle = await fs.open(info.path, 'r')
    let content = ''
    try {
      const buffer = Buffer.alloc(400_000)
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      content = buffer.subarray(0, bytesRead).toString('utf8')
    } finally { await handle.close() }
    return { path: info.path, kind: 'text', mimeType: 'text/plain', text: content, size: info.size, name: info.name }
  }
  if (IMAGE_TYPES[extension] && info.size <= 12 * 1024 * 1024) {
    const data = (await fs.readFile(info.path)).toString('base64')
    return { path: info.path, kind: 'image', mimeType: IMAGE_TYPES[extension], data: `data:${IMAGE_TYPES[extension]};base64,${data}`, size: info.size, name: info.name }
  }
  if (extension === '.pdf' && info.size <= 12 * 1024 * 1024) {
    const data = (await fs.readFile(info.path)).toString('base64')
    return { path: info.path, kind: 'pdf', mimeType: 'application/pdf', data: `data:application/pdf;base64,${data}`, size: info.size, name: info.name }
  }
  if (MEDIA_TYPES[extension] && info.size <= 24 * 1024 * 1024) {
    const data = (await fs.readFile(info.path)).toString('base64')
    return { path: info.path, kind: 'media', mimeType: MEDIA_TYPES[extension], data: `data:${MEDIA_TYPES[extension]};base64,${data}`, size: info.size, name: info.name }
  }
  return { path: info.path, kind: 'metadata', mimeType: 'application/octet-stream', size: info.size, name: info.name }
}

/**
 * Returns safe media metadata without decoding or executing the media file.
 * Electron's renderer can use this for a richer details panel; when no native
 * decoder is available we intentionally leave duration/dimensions undefined.
 */
export async function getMediaMetadata(inputPath: string): Promise<MediaMetadata> {
  const info = await inspectPath(inputPath)
  if (info.kind !== 'file') throw new Error('只能读取文件媒体信息')
  const mimeType = MEDIA_TYPES[info.extension.toLowerCase()] ?? 'application/octet-stream'
  return { path: info.path, mimeType, size: info.size, modifiedAt: info.modifiedAt }
}

export async function hashFile(inputPath: string): Promise<string> {
  const absolute = path.resolve(inputPath)
  await fs.stat(absolute)
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(absolute)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

async function collectFiles(root: string, output: string[], depth = 0): Promise<void> {
  if (output.length >= 10_000 || depth > 20) return
  let entries: import('node:fs').Dirent[]
  try { entries = await fs.readdir(root, { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    if (output.length >= 10_000) break
    const fullPath = path.join(root, entry.name)
    if (entry.isDirectory()) await collectFiles(fullPath, output, depth + 1)
    else if (entry.isFile()) output.push(fullPath)
  }
}

export async function scanDuplicates(roots: string[]): Promise<DuplicateGroup[]> {
  const files: string[] = []
  for (const root of roots.slice(0, 50)) {
    const info = await inspectPath(root)
    if (info.kind === 'directory') await collectFiles(info.path, files)
  }
  const bySize = new Map<number, string[]>()
  for (const file of new Set(files)) {
    try { const stat = await fs.stat(file); const group = bySize.get(stat.size) ?? []; group.push(file); bySize.set(stat.size, group) } catch { /* changed */ }
  }
  const groups = new Map<string, DuplicateGroup>()
  for (const [size, candidates] of bySize) {
    if (candidates.length < 2) continue
    const byHash = new Map<string, string[]>()
    for (const candidate of candidates) { try { const hash = await hashFile(candidate); const group = byHash.get(hash) ?? []; group.push(candidate); byHash.set(hash, group) } catch { /* changed */ } }
    for (const [hash, matches] of byHash) if (matches.length > 1) groups.set(hash, { key: hash, size, items: await Promise.all(matches.map(async (file) => { const stat = await fs.stat(file); return { path: file, name: path.basename(file), size: stat.size, modifiedAt: stat.mtimeMs, hash } })) })
  }
  return [...groups.values()]
}
