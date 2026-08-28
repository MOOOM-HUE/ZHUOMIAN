import { afterEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createDirectory, moveDirectory, moveFiles, nextAvailablePath, safeFolderName, undoLast } from '../src/main/fileService'

const temporaryDirectories: string[] = []
async function temporaryDirectory() { const value = await fs.mkdtemp(path.join(os.tmpdir(), 'file-canvas-')); temporaryDirectories.push(value); return value }
afterEach(async () => { await Promise.all(temporaryDirectories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true }))) })

describe('safe file operations', () => {
  it('sanitizes folder names and rejects traversal', () => {
    expect(safeFolderName('  项目:资料  ')).toBe('项目资料')
    expect(() => safeFolderName('..')).toThrow()
  })

  it('creates a directory inside the selected parent', async () => {
    const root = await temporaryDirectory()
    const info = await createDirectory(root, '文档')
    expect(info.kind).toBe('directory')
    expect(info.path).toBe(path.join(root, '文档'))
  })

  it('treats an existing directory with the same name as a safe link', async () => {
    const root = await temporaryDirectory()
    await fs.mkdir(path.join(root, 'already-there'))
    const info = await createDirectory(root, 'already-there')
    expect(info.kind).toBe('directory')
    expect(info.path).toBe(path.join(root, 'already-there'))
  })

  it('moves and undoes a file in the current session', async () => {
    const root = await temporaryDirectory()
    const sourceDir = path.join(root, 'source'); const targetDir = path.join(root, 'target')
    await fs.mkdir(sourceDir); await fs.mkdir(targetDir)
    const source = path.join(sourceDir, 'note.txt'); await fs.writeFile(source, 'hello')
    const [result] = await moveFiles([source], targetDir, {})
    expect(result.status).toBe('moved')
    expect(await fs.readFile(path.join(targetDir, 'note.txt'), 'utf8')).toBe('hello')
    const undo = await undoLast()
    expect(undo && 'status' in undo ? undo.status : '').toBe('moved')
    expect(await fs.readFile(source, 'utf8')).toBe('hello')
  })

  it('generates deterministic conflict names', () => {
    const target = path.join('C:\\', 'a', 'report.pdf')
    expect(nextAvailablePath(target, new Set([target.toLowerCase()]))).toContain('report (1).pdf')
  })

  it('moves a real folder under another folder and can undo it', async () => {
    const root = await temporaryDirectory()
    const source = path.join(root, '项目资料'); const target = path.join(root, '总收纳箱')
    await fs.mkdir(source); await fs.mkdir(target); await fs.writeFile(path.join(source, '内容.txt'), 'data')
    const moved = await moveDirectory(source, target)
    expect(moved.path).toBe(path.join(target, '项目资料'))
    expect(await fs.readFile(path.join(moved.path, '内容.txt'), 'utf8')).toBe('data')
    const undone = await undoLast()
    expect(undone && 'status' in undone ? undone.status : '').toBe('moved')
    expect(await fs.readFile(path.join(source, '内容.txt'), 'utf8')).toBe('data')
  })

  it('refuses to move a folder into itself', async () => {
    const root = await temporaryDirectory()
    const source = path.join(root, 'parent'); const child = path.join(source, 'child')
    await fs.mkdir(child, { recursive: true })
    await expect(moveDirectory(source, child)).rejects.toThrow('自身内部')
  })
})
