import { shell } from 'electron'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import type { PathInfo } from '../shared/types'
import { inspectPath } from './fileService'

const execFileAsync = promisify(execFile)

function normalized(inputPath: string): string { return path.resolve(inputPath) }

/** Refuse paths whose removal could damage Windows or the application itself. */
export function assertDeletablePath(inputPath: string): string {
  const target = normalized(inputPath)
  const root = path.parse(target).root
  if (target.toLowerCase() === root.toLowerCase()) throw new Error('不能删除磁盘根目录')
  const protectedRoots = [process.env.WINDIR, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData].filter(Boolean).map((item) => normalized(item as string).toLowerCase())
  if (protectedRoots.some((protectedRoot) => target.toLowerCase() === protectedRoot || target.toLowerCase().startsWith(`${protectedRoot}${path.sep}`))) throw new Error('不能删除 Windows 系统目录')
  return target
}

export function assertNotProtectedPath(inputPath: string, protectedPaths: string[] = []): string {
  const target = normalized(inputPath).toLowerCase()
  for (const protectedPath of protectedPaths) {
    if (!protectedPath?.trim()) continue
    const root = normalized(protectedPath).toLowerCase()
    if (target === root || target.startsWith(`${root}${path.sep}`)) throw new Error('该路径位于受保护目录中，请先在设置中解除保护')
  }
  return inputPath
}

export async function trashPath(inputPath: string, expectedKind: 'file' | 'directory', protectedPaths: string[] = []): Promise<PathInfo> {
  const target = assertDeletablePath(inputPath)
  assertNotProtectedPath(target, protectedPaths)
  const info = await inspectPath(target)
  if (info.kind !== expectedKind) throw new Error(info.kind === 'missing' ? '项目已不存在' : '项目类型与记录不一致')
  await shell.trashItem(target)
  return info
}

/**
 * Restore an item from the Windows Recycle Bin by its original path.  The
 * PowerShell script is static and receives the path through an environment
 * variable, so user paths are never interpolated into shell code.
 */
export async function restoreTrashPath(inputPath: string): Promise<PathInfo> {
  const target = assertDeletablePath(inputPath)
  if ((await inspectPath(target)).kind !== 'missing') throw new Error('原位置已经存在项目，无法覆盖恢复')
  const script = [
    '$ErrorActionPreference = "Stop"',
    '$original = [IO.Path]::GetFullPath($env:FILE_CANVAS_ORIGINAL_PATH)',
    '$parent = [IO.Path]::GetDirectoryName($original)',
    '$name = [IO.Path]::GetFileName($original)',
    '$shell = New-Object -ComObject Shell.Application',
    '$bin = $shell.Namespace(10)',
    '$found = $null',
    'foreach ($item in $bin.Items()) { try { $from = [string]$item.ExtendedProperty("System.Recycle.DeletedFrom"); $from = $from.TrimEnd("\\", "/"); if (($from -ieq $original.TrimEnd("\\", "/")) -or (($from -ieq $parent.TrimEnd("\\", "/")) -and ($item.Name -ieq $name))) { $found = $item; break } } catch {} }',
    'if ($null -eq $found) { exit 3 }',
    '$found.InvokeVerb("undelete")'
  ].join('; ')
  try {
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { windowsHide: true, env: { ...process.env, FILE_CANVAS_ORIGINAL_PATH: target } })
  } catch {
    throw new Error('回收站中找不到该项目，可能已被清空或改名')
  }
  const restored = await inspectPath(target)
  if (restored.kind === 'missing') throw new Error('回收站恢复未完成，请在系统回收站中手动恢复')
  return restored
}

export async function fingerprint(info: PathInfo): Promise<{ size: number; modifiedAt: number }> {
  if (info.kind === 'missing') throw new Error('项目不存在')
  // The caller may invoke this immediately after moving an item to the
  // Recycle Bin, so the original path is no longer present.  PathInfo was
  // inspected immediately before the operation and already contains the
  // stable metadata needed for the lightweight undo guard.
  return { size: info.size, modifiedAt: info.modifiedAt }
}
