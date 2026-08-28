import { afterEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { hashFile, listDirectoryChildren, readPreview, scanDuplicates } from '../src/main/directoryService'

const roots: string[] = []
async function tempRoot() { const root = await fs.mkdtemp(path.join(os.tmpdir(), 'file-canvas-dir-')); roots.push(root); return root }
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true }))) })

describe('directory browsing and safe preview helpers', () => {
  it('loads only direct children and reads bounded text previews', async () => {
    const root = await tempRoot(); await fs.mkdir(path.join(root, 'nested')); await fs.writeFile(path.join(root, 'readme.md'), '# hello')
    const children = await listDirectoryChildren(root)
    expect(children.map((item) => item.name)).toEqual(['nested', 'readme.md'])
    const preview = await readPreview(path.join(root, 'readme.md'))
    expect(preview.kind).toBe('text'); expect(preview.text).toContain('# hello')
  })

  it('hashes files and reports content duplicates without deleting them', async () => {
    const root = await tempRoot(); const one = path.join(root, 'one.txt'); const two = path.join(root, 'renamed.txt')
    await fs.writeFile(one, 'same content'); await fs.writeFile(two, 'same content')
    expect(await hashFile(one)).toBe(await hashFile(two))
    const groups = await scanDuplicates([root])
    expect(groups).toHaveLength(1); expect(groups[0].items).toHaveLength(2); expect(await fs.access(one)).toBeUndefined()
  })
})
