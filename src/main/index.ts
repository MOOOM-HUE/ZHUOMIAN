import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { promises as fs, watch, type FSWatcher } from 'node:fs'
import path from 'node:path'
import { classify, testAi } from './ai'
import { checkMoveConflicts, createDirectory, inspectPath, moveDirectory, moveFiles, restoreOperation, undoLast } from './fileService'
import { assertNotProtectedPath, fingerprint, restoreTrashPath, trashPath } from './trashService'
import { loadState, saveApiKey, saveState } from './storage'
import { getMediaMetadata, hashFile, listDirectoryChildren, readPreview, scanDuplicates } from './directoryService'
import { loadHistory, markUndone, recordOperation } from './history'
import type { AiFileInput, AiFolderInput, AppSettings, ConflictChoice, FolderModule, OperationRecord, PersistedState, SuperContainer, UndoResult } from '../shared/types'
import { isPersistedState } from '../shared/validation'

const workspaceWatchers = new Map<string, FSWatcher[]>()
function stopWatchers(workspaceId: string): void { for (const watcher of workspaceWatchers.get(workspaceId) ?? []) watcher.close(); workspaceWatchers.delete(workspaceId) }

async function restoreHistoryRecord(record: OperationRecord): Promise<UndoResult> {
  try {
    if ((record.action ?? 'move') === 'delete') {
      const restored = await restoreTrashPath(record.from)
      return { sourcePath: record.from, targetPath: restored.path, status: 'restored', entityId: record.entityId, kind: record.kind }
    }
    const restored = await restoreOperation(record)
    if ('conflict' in restored) return restored
    if (restored.status === 'moved') return { sourcePath: restored.sourcePath, targetPath: restored.targetPath, status: 'moved', entityId: record.entityId, kind: record.kind }
    if (restored.status === 'failed') return { sourcePath: restored.sourcePath, targetPath: restored.targetPath, status: 'failed', error: restored.error, entityId: record.entityId, kind: record.kind }
    return { sourcePath: restored.sourcePath, targetPath: restored.targetPath, status: 'failed', error: restored.error ?? '撤销被跳过', entityId: record.entityId, kind: record.kind }
  } catch (error) {
    return { sourcePath: record.from, status: 'failed', error: error instanceof Error ? error.message : '撤销失败' }
  }
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    backgroundColor: '#090b14',
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  if (process.env.ELECTRON_RENDERER_URL) window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else window.loadFile(path.join(__dirname, '../renderer/index.html'))
}

app.whenReady().then(() => {
  ipcMain.handle('dialog:directory', async () => {
    const result = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })
    return result.canceled ? null : result.filePaths[0]
  })
  ipcMain.handle('dialog:file', async () => {
    const result = await dialog.showOpenDialog({ properties: ['openFile'] })
    return result.canceled ? null : result.filePaths[0]
  })
  ipcMain.handle('backup:export', async (_event, state: PersistedState) => {
    const result = await dialog.showSaveDialog({ defaultPath: '文件画布-工作区备份.json', filters: [{ name: 'JSON', extensions: ['json'] }] })
    if (result.canceled || !result.filePath) return { ok: false, message: '已取消导出' }
    const clean = structuredClone(state)
    clean.settings.hasApiKey = false
    await fs.writeFile(result.filePath, JSON.stringify(clean, null, 2), 'utf8')
    return { ok: true, path: result.filePath }
  })
  ipcMain.handle('backup:import', async () => {
    const result = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] })
    if (result.canceled || !result.filePaths[0]) return null
    const parsed = JSON.parse(await fs.readFile(result.filePaths[0], 'utf8')) as unknown
    if (!isPersistedState(parsed)) throw new Error('备份文件格式无效')
    const current = await loadState()
    return { ...parsed, settings: { ...parsed.settings, hasApiKey: current.settings.hasApiKey } }
  })
  ipcMain.handle('path:desktop', () => app.getPath('desktop'))
  ipcMain.handle('path:inspect', (_event, paths: string[]) => Promise.all(paths.slice(0, 500).map(inspectPath)))
  ipcMain.handle('directory:create', (_event, parent: string, name: string) => createDirectory(parent, name))
  ipcMain.handle('file:conflicts', (_event, sources: string[], target: string) => checkMoveConflicts(sources, target))
  ipcMain.handle('file:move', async (_event, sources: string[], target: string, choices: Record<string, ConflictChoice>, context?: { workspaceId?: string; entityId?: string }) => {
    const state = await loadState()
    for (const source of sources) assertNotProtectedPath(source, state.settings.protectedPaths)
    const results = await moveFiles(sources, target, choices, context)
    await Promise.all(results.filter((result) => result.status === 'moved' && result.targetPath).map(async (result) => {
      const info = await inspectPath(result.targetPath!)
      return recordOperation({ id: crypto.randomUUID(), action: 'move', kind: 'file', workspaceId: context?.workspaceId, entityId: context?.entityId, from: result.sourcePath, to: result.targetPath!, createdAt: Date.now(), status: 'completed', sourceSize: info.size, sourceModifiedAt: info.modifiedAt, fingerprint: await fingerprint(info) })
    }))
    return results
  })
  ipcMain.handle('directory:move', async (_event, source: string, target: string, context?: { workspaceId?: string; entityId?: string }) => {
    const state = await loadState()
    assertNotProtectedPath(source, state.settings.protectedPaths)
    const info = await moveDirectory(source, target, context)
    await recordOperation({ id: crypto.randomUUID(), action: 'move', kind: 'directory', workspaceId: context?.workspaceId, entityId: context?.entityId, from: source, to: info.path, createdAt: Date.now(), status: 'completed', sourceSize: 0, sourceModifiedAt: Date.now(), fingerprint: { size: 0, modifiedAt: info.modifiedAt } })
    return info
  })
  ipcMain.handle('path:delete', async (_event, target: string, kind: 'file' | 'directory', context?: { workspaceId?: string; entityId?: string }) => {
    const state = await loadState()
    const info = await trashPath(target, kind, state.settings.protectedPaths)
    const record = { id: crypto.randomUUID(), action: 'delete' as const, kind, workspaceId: context?.workspaceId, entityId: context?.entityId, from: info.path, createdAt: Date.now(), status: 'completed' as const, sourceSize: info.size, sourceModifiedAt: info.modifiedAt, fingerprint: await fingerprint(info) }
    await recordOperation(record)
    return { path: info.path, status: 'trashed' as const }
  })
  ipcMain.handle('directory:children', (_event, directory: string) => listDirectoryChildren(directory))
  ipcMain.handle('file:preview', (_event, file: string) => readPreview(file))
  ipcMain.handle('file:mediaMetadata', (_event, file: string) => getMediaMetadata(file))
  ipcMain.handle('path:open', async (_event, file: string) => {
    try { const absolute = path.resolve(file); const info = await inspectPath(absolute); if (info.kind === 'missing') return { ok: false, message: '路径不存在' }; if (info.kind === 'file') { shell.showItemInFolder(absolute); return { ok: true } }; const error = await shell.openPath(absolute); return error ? { ok: false, message: error } : { ok: true } } catch (error) { return { ok: false, message: error instanceof Error ? error.message : '无法打开路径' } }
  })
  ipcMain.handle('file:hash', (_event, file: string) => hashFile(file))
  ipcMain.handle('file:duplicates', (_event, roots: string[]) => scanDuplicates(roots))
  ipcMain.handle('file:undo', async () => {
    const records = await loadHistory()
    const latest = [...records].reverse().find((entry) => entry.status === 'completed')
    if (latest) {
      const result = await restoreHistoryRecord(latest)
      if (!('conflict' in result) && (result.status === 'moved' || result.status === 'restored')) await markUndone(latest.id)
      return result
    }
    return undoLast()
  })
  ipcMain.handle('watcher:start', (event, workspaceId: string, paths: string[]) => {
    stopWatchers(workspaceId)
    const watchers: FSWatcher[] = []
    for (const inputPath of paths.slice(0, 50)) {
      try {
        const watcher = watch(inputPath, { recursive: true }, async (eventType, filename) => {
          const changedPath = filename ? path.join(inputPath, filename.toString()) : inputPath
          const kind = eventType === 'change' ? 'changed' : (await inspectPath(changedPath)).kind === 'missing' ? 'deleted' : 'created'
          event.sender.send('watcher:event', { workspaceId, path: changedPath, kind })
        })
        watchers.push(watcher)
      } catch { /* inaccessible roots are reported through normal validity checks */ }
    }
    workspaceWatchers.set(workspaceId, watchers)
  })
  ipcMain.handle('watcher:stop', (_event, workspaceId: string) => stopWatchers(workspaceId))
  ipcMain.handle('state:load', async () => { const state = await loadState(); state.history = await loadHistory(); return state })
  ipcMain.handle('state:save', async (_event, state: PersistedState) => { state.history = await loadHistory(); return saveState(state) })
  ipcMain.handle('ai:key', (_event, key: string) => saveApiKey(key))
  ipcMain.handle('ai:test', (_event, settings: Pick<AppSettings, 'baseUrl' | 'model'>) => testAi(settings))
  ipcMain.handle('ai:classify', (_event, files: AiFileInput[], folders: AiFolderInput[], containers: Pick<SuperContainer, 'id' | 'name'>[], settings: Pick<AppSettings, 'baseUrl' | 'model' | 'aiInstructions'>, memory?: Record<string, string>) => classify(files, folders, containers, settings, memory))
  ipcMain.handle('history:list', () => loadHistory())
  ipcMain.handle('history:undo', async (_event, id: string) => {
    const record = (await loadHistory()).find((entry) => entry.id === id)
    if (!record || record.status !== 'completed') throw new Error('找不到可撤销的操作')
    const result = await restoreHistoryRecord(record)
    if (!('conflict' in result) && (result.status === 'moved' || result.status === 'restored')) await markUndone(id)
    return result
  })
  createWindow()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
})

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
