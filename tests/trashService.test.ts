import { afterEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const { trashItem } = vi.hoisted(() => ({ trashItem: vi.fn(async () => undefined) }))
vi.mock('electron', () => ({ shell: { trashItem } }))

import { assertDeletablePath, assertNotProtectedPath, fingerprint, trashPath } from '../src/main/trashService'

const temporaryDirectories: string[] = []
async function temporaryDirectory() {
  const value = await fs.mkdtemp(path.join(os.tmpdir(), 'file-canvas-trash-'))
  temporaryDirectories.push(value)
  return value
}

afterEach(async () => {
  trashItem.mockClear()
  await Promise.all(temporaryDirectories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })))
})

describe('Recycle Bin safety boundary', () => {
  it('rejects a disk root', () => expect(() => assertDeletablePath(path.parse(process.cwd()).root)).toThrow('磁盘根目录'))

  it('rejects items inside a user protected directory', async () => {
    const root = await temporaryDirectory()
    expect(() => assertNotProtectedPath(path.join(root, 'nested', 'note.txt'), [root])).toThrow('受保护目录')
  })

  it('validates kind and delegates only the selected path to the shell', async () => {
    const root = await temporaryDirectory()
    const file = path.join(root, 'note.txt')
    await fs.writeFile(file, 'hello')
    const info = await trashPath(file, 'file')
    expect(info.kind).toBe('file')
    expect(trashItem).toHaveBeenCalledWith(path.resolve(file))
    await expect(trashPath(file, 'directory')).rejects.toThrow('项目类型')
  })

  it('can fingerprint an item from the pre-trash metadata snapshot', async () => {
    await expect(fingerprint({ path: 'gone.txt', name: 'gone.txt', kind: 'file', extension: '.txt', size: 12, modifiedAt: 42, fileCount: 0, folderCount: 0 })).resolves.toEqual({ size: 12, modifiedAt: 42 })
  })
})
