import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { FileCanvasApi } from '../shared/types'

const api: FileCanvasApi = {
  getDroppedPath: (file) => webUtils.getPathForFile(file),
  selectDirectory: () => ipcRenderer.invoke('dialog:directory'),
  selectFile: () => ipcRenderer.invoke('dialog:file'),
  getDesktopPath: () => ipcRenderer.invoke('path:desktop'),
  inspectPaths: (paths) => ipcRenderer.invoke('path:inspect', paths),
  createDirectory: (parent, name) => ipcRenderer.invoke('directory:create', parent, name),
  checkMoveConflicts: (sources, target) => ipcRenderer.invoke('file:conflicts', sources, target),
  moveFiles: (sources, target, choices, context) => ipcRenderer.invoke('file:move', sources, target, choices, context),
  moveDirectory: (source, target, context) => ipcRenderer.invoke('directory:move', source, target, context),
  deletePath: (file, kind, context) => ipcRenderer.invoke('path:delete', file, kind, context),
  listDirectoryChildren: (directory) => ipcRenderer.invoke('directory:children', directory),
  readPreview: (file) => ipcRenderer.invoke('file:preview', file),
  getMediaMetadata: (file) => ipcRenderer.invoke('file:mediaMetadata', file),
  openPath: (file) => ipcRenderer.invoke('path:open', file),
  hashFile: (file) => ipcRenderer.invoke('file:hash', file),
  scanDuplicates: (roots) => ipcRenderer.invoke('file:duplicates', roots),
  startWorkspaceWatcher: (workspaceId, paths) => ipcRenderer.invoke('watcher:start', workspaceId, paths),
  stopWorkspaceWatcher: (workspaceId) => ipcRenderer.invoke('watcher:stop', workspaceId),
  onWatcherEvent: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: { workspaceId: string; path: string; kind: 'created' | 'changed' | 'deleted' }) => callback(payload)
    ipcRenderer.on('watcher:event', listener)
    return () => ipcRenderer.removeListener('watcher:event', listener)
  },
  listHistory: () => ipcRenderer.invoke('history:list'),
  undoOperation: (id) => ipcRenderer.invoke('history:undo', id),
  undoLast: () => ipcRenderer.invoke('file:undo'),
  loadState: () => ipcRenderer.invoke('state:load'),
  saveState: (state) => ipcRenderer.invoke('state:save', state),
  exportBackup: (state) => ipcRenderer.invoke('backup:export', state),
  importBackup: () => ipcRenderer.invoke('backup:import'),
  saveApiKey: (key) => ipcRenderer.invoke('ai:key', key),
  testAi: (settings) => ipcRenderer.invoke('ai:test', settings),
  classify: (files, folders, containers, settings, memory) => ipcRenderer.invoke('ai:classify', files, folders, containers, settings, memory)
}

contextBridge.exposeInMainWorld('fileCanvas', api)
