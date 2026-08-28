import { create } from 'zustand'
import type { AppSettings, ClassificationRule, FileCard, FolderModule, PersistedState, SuperContainer, Workspace, WorkspaceView } from '../../shared/types'

type State = PersistedState & {
  hydrated: boolean
  hydrate(): Promise<void>
  setActive(id: string): void
  addWorkspace(): void
  renameWorkspace(id: string, name: string): void
  deleteWorkspace(id: string): void
  addFiles(files: FileCard[]): void
  removeFiles(ids: string[]): void
  updateFilePosition(id: string, x: number, y: number): void
  addFolder(folder: FolderModule): void
  removeFolder(id: string): void
  updateFolderPosition(id: string, x: number, y: number): void
  addContainer(container: SuperContainer): void
  removeContainer(id: string): void
  updateContainerPosition(id: string, x: number, y: number): void
  assignFolder(id: string, containerId: string | null, x: number, y: number): void
  updateFolderLocation(id: string, path: string, name: string, containerId: string | null, x: number, y: number, fileCount?: number): void
  patchWorkspace(id: string, patch: Partial<Workspace>): void
  patchView(patch: Partial<WorkspaceView>): void
  updateTags(type: 'file' | 'folder' | 'container', id: string, tags: string[]): void
  markPathStatus(path: string, valid: boolean): void
  markDeleted(type: 'file' | 'folder' | 'container', id: string): void
  restorePath(path: string): void
  patchSettings(settings: Partial<AppSettings>): void
  replaceState(next: PersistedState): void
  updateEntityPath(type: 'file' | 'folder' | 'container', id: string, path: string, info?: { name?: string; size?: number; modifiedAt?: number; fileCount?: number }): void
  toggleFavorite(type: 'file' | 'folder' | 'container', id: string): void
  addRule(rule: ClassificationRule): void
  removeRule(id: string): void
  rememberClassification(key: string, targetId: string): void
}

const fallback = (): PersistedState => {
  const id = crypto.randomUUID()
  return { version: 2, activeWorkspaceId: id, workspaces: [{ id, name: '我的工作区', createdAt: Date.now(), containers: [], folders: [], files: [], view: { viewMode: 'canvas', zoom: 1, snapToGrid: true, search: '', filterKind: 'all', tagFilter: '', onlyInvalid: false, onlyFavorites: false, sizeFilter: 'all', modifiedFilter: 'all' }, watchEnabled: false, rules: [], classificationMemory: {}, reminderEnabled: true, reminderThreshold: 10 }], settings: { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen3.7', reduceMotion: false, onboardingDone: false, hasApiKey: false, theme: 'dark', realDeleteEnabled: false, protectedPaths: [], aiInstructions: '', reminderEnabled: true, reminderThreshold: 10 }, history: [] }
}

function mapWorkspace(workspaces: Workspace[], id: string, map: (workspace: Workspace) => Workspace): Workspace[] {
  return workspaces.map((workspace) => workspace.id === id ? map(workspace) : workspace)
}

export const useAppStore = create<State>((set, get) => ({
  ...fallback(), hydrated: false,
  hydrate: async () => {
    try {
      const loaded = await window.fileCanvas.loadState()
      const paths = [...new Set(loaded.workspaces.flatMap((workspace) => [...workspace.files.map((file) => file.path), ...workspace.folders.map((folder) => folder.path), ...(workspace.containers ?? []).map((container) => container.path).filter(Boolean)]))]
      const infos = []
      for (let index = 0; index < paths.length; index += 500) infos.push(...await window.fileCanvas.inspectPaths(paths.slice(index, index + 500)))
      const byPath = new Map(infos.map((info) => [info.path.toLowerCase(), info]))
      const workspaces = loaded.workspaces.map((workspace) => ({
        ...workspace,
        containers: (workspace.containers ?? []).map((container) => {
          const info = container.path ? byPath.get(container.path.toLowerCase()) : undefined
          return { ...container, favorite: container.favorite ?? false, path: container.path ?? '', valid: info?.kind === 'directory', folderCount: info?.kind === 'directory' ? info.folderCount : 0, position: container.position ?? { x: 60, y: 90 }, size: { width: container.size?.width ?? 820, height: container.size?.height ?? 400 } }
        }),
        files: workspace.files.map((file) => {
          const info = byPath.get(file.path.toLowerCase())
          return { ...file, favorite: file.favorite ?? false, valid: info?.kind === 'file', size: info?.kind === 'file' ? info.size : file.size, modifiedAt: info?.kind === 'file' ? info.modifiedAt : file.modifiedAt, position: file.position ?? { x: 80, y: 100 } }
        }),
        folders: workspace.folders.map((folder) => {
          const info = byPath.get(folder.path.toLowerCase())
          return { ...folder, favorite: folder.favorite ?? false, valid: info?.kind === 'directory', fileCount: info?.kind === 'directory' ? info.fileCount : folder.fileCount, position: folder.position ?? { x: 80, y: 100 }, size: { width: folder.size?.width ?? 270, height: folder.size?.height ?? 158 }, containerId: folder.containerId ?? null, lastCheckedAt: Date.now() }
        })
      }))
      set({ ...loaded, workspaces, hydrated: true })
    } catch { set({ hydrated: true }) }
  },
  setActive: (id) => set({ activeWorkspaceId: id }),
  addWorkspace: () => set((state) => { const id = crypto.randomUUID(); return { activeWorkspaceId: id, workspaces: [...state.workspaces, { id, name: `工作区 ${state.workspaces.length + 1}`, createdAt: Date.now(), containers: [], folders: [], files: [], view: { viewMode: 'canvas', zoom: 1, snapToGrid: true, search: '', filterKind: 'all', tagFilter: '', onlyInvalid: false, onlyFavorites: false, sizeFilter: 'all', modifiedFilter: 'all' }, watchEnabled: false, rules: [], classificationMemory: {}, reminderEnabled: true, reminderThreshold: 10 }] } }),
  renameWorkspace: (id, name) => set((state) => ({ workspaces: state.workspaces.map((workspace) => workspace.id === id ? { ...workspace, name: name.trim() || workspace.name } : workspace) })),
  deleteWorkspace: (id) => set((state) => {
    if (state.workspaces.length === 1) return state
    const workspaces = state.workspaces.filter((workspace) => workspace.id !== id)
    return { workspaces, activeWorkspaceId: state.activeWorkspaceId === id ? workspaces[0].id : state.activeWorkspaceId }
  }),
  addFiles: (files) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => ({ ...workspace, files: [...workspace.files.filter((file) => !files.some((next) => next.path.toLowerCase() === file.path.toLowerCase())), ...files] })) })),
  removeFiles: (ids) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => ({ ...workspace, files: workspace.files.filter((file) => !ids.includes(file.id)) })) })),
  updateFilePosition: (id, x, y) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => ({ ...workspace, files: workspace.files.map((file) => file.id === id ? { ...file, position: { x, y } } : file) })) })),
  addFolder: (folder) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => ({ ...workspace, folders: [...workspace.folders.filter((item) => item.path.toLowerCase() !== folder.path.toLowerCase()), folder] })) })),
  removeFolder: (id) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => ({ ...workspace, folders: workspace.folders.filter((folder) => folder.id !== id) })) })),
  updateFolderPosition: (id, x, y) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => ({ ...workspace, folders: workspace.folders.map((folder) => folder.id === id ? { ...folder, position: { x, y } } : folder) })) })),
  addContainer: (container) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => ({ ...workspace, containers: [...(workspace.containers ?? []).filter((item) => item.id !== container.id && (!container.path || item.path.toLowerCase() !== container.path.toLowerCase())), container] })) })),
  removeContainer: (id) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => {
    const container = (workspace.containers ?? []).find((item) => item.id === id)
    return { ...workspace, containers: (workspace.containers ?? []).filter((item) => item.id !== id), folders: workspace.folders.map((folder) => folder.containerId === id ? { ...folder, containerId: null, position: { x: (container?.position.x ?? 0) + folder.position.x, y: (container?.position.y ?? 0) + 70 + folder.position.y } } : folder) }
  }) })),
  updateContainerPosition: (id, x, y) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => ({ ...workspace, containers: (workspace.containers ?? []).map((container) => container.id === id ? { ...container, position: { x, y } } : container) })) })),
  assignFolder: (id, containerId, x, y) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => ({ ...workspace, folders: workspace.folders.map((folder) => folder.id === id ? { ...folder, containerId, position: { x, y } } : folder) })) })),
  updateFolderLocation: (id, path, name, containerId, x, y, fileCount) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => ({ ...workspace, folders: workspace.folders.map((folder) => folder.id === id ? { ...folder, path, name, containerId, valid: true, fileCount: fileCount ?? folder.fileCount, position: { x, y }, lastCheckedAt: Date.now() } : folder) })) })),
  patchWorkspace: (id, patch) => set((state) => ({ workspaces: state.workspaces.map((workspace) => workspace.id === id ? { ...workspace, ...patch } : workspace) })),
  patchView: (patch) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => ({ ...workspace, view: { viewMode: 'canvas', zoom: 1, snapToGrid: true, search: '', filterKind: 'all', tagFilter: '', onlyInvalid: false, ...(workspace.view ?? {}), ...patch, sizeFilter: patch.sizeFilter ?? workspace.view?.sizeFilter ?? 'all', modifiedFilter: patch.modifiedFilter ?? workspace.view?.modifiedFilter ?? 'all' } })) })),
  updateTags: (type, id, tags) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => ({ ...workspace, files: type === 'file' ? workspace.files.map((item) => item.id === id ? { ...item, tags } : item) : workspace.files, folders: type === 'folder' ? workspace.folders.map((item) => item.id === id ? { ...item, tags } : item) : workspace.folders, containers: type === 'container' ? (workspace.containers ?? []).map((item) => item.id === id ? { ...item, tags } : item) : workspace.containers })) })),
  markPathStatus: (path, valid) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => ({ ...workspace, files: workspace.files.map((item) => item.path.toLowerCase() === path.toLowerCase() ? { ...item, valid } : item), folders: workspace.folders.map((item) => item.path.toLowerCase() === path.toLowerCase() ? { ...item, valid, lastCheckedAt: Date.now() } : item), containers: (workspace.containers ?? []).map((item) => item.path.toLowerCase() === path.toLowerCase() ? { ...item, valid } : item) })) })),
  markDeleted: (type, id) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => {
    const target = type === 'file' ? workspace.files.find((item) => item.id === id) : type === 'folder' ? workspace.folders.find((item) => item.id === id) : (workspace.containers ?? []).find((item) => item.id === id)
    if (!target) return workspace
    const root = target.path.toLowerCase()
    const under = (value: string) => { const normalized = value.toLowerCase(); return normalized === root || normalized.startsWith(`${root}\\`) || normalized.startsWith(`${root}/`) }
    const removedFolders = type === 'folder' ? workspace.folders.filter((item) => item.id === id) : type === 'container' ? workspace.folders.filter((item) => under(item.path)) : []
    const removedByContainer = new Map<string, number>()
    for (const folder of removedFolders) if (folder.containerId) removedByContainer.set(folder.containerId, (removedByContainer.get(folder.containerId) ?? 0) + 1)
    const folders = workspace.folders.map((item) => (type === 'folder' ? item.id === id : type === 'container' && under(item.path)) ? { ...item, deleted: true, valid: false } : item)
    return {
      ...workspace,
      files: workspace.files.map((item) => (type === 'file' ? item.id === id : under(item.path)) ? { ...item, deleted: true, valid: false } : item),
      folders,
      containers: (workspace.containers ?? []).map((item) => {
        if (type === 'container' && item.id === id) return { ...item, deleted: true, valid: false }
        const removed = removedByContainer.get(item.id) ?? 0
        return removed ? { ...item, folderCount: Math.max(0, item.folderCount - removed) } : item
      })
    }
  }) })),
  restorePath: (path) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => {
    const root = path.toLowerCase()
    const under = (value: string) => { const normalized = value.toLowerCase(); return normalized === root || normalized.startsWith(`${root}\\`) || normalized.startsWith(`${root}/`) }
    const restoredFolders = workspace.folders.filter((item) => item.deleted && under(item.path))
    const restoredByContainer = new Map<string, number>()
    for (const folder of restoredFolders) if (folder.containerId) restoredByContainer.set(folder.containerId, (restoredByContainer.get(folder.containerId) ?? 0) + 1)
    return { ...workspace, files: workspace.files.map((item) => under(item.path) ? { ...item, deleted: false, valid: true } : item), folders: workspace.folders.map((item) => under(item.path) ? { ...item, deleted: false, valid: true } : item), containers: (workspace.containers ?? []).map((item) => { const restored = restoredByContainer.get(item.id) ?? 0; const restoringSelf = under(item.path) && item.deleted; return restoringSelf ? { ...item, deleted: false, valid: true } : restored ? { ...item, folderCount: item.folderCount + restored } : item }) }
  }) })),
  patchSettings: (settings) => set((state) => ({ settings: { ...state.settings, ...settings } })),
  replaceState: (next) => set({ ...next, hydrated: true }),
  updateEntityPath: (type, id, path, info) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => ({
    ...workspace,
    files: type === 'file' ? workspace.files.map((item) => item.id === id ? { ...item, path, name: info?.name ?? item.name, size: info?.size ?? item.size, modifiedAt: info?.modifiedAt ?? item.modifiedAt, valid: true, deleted: false } : item) : workspace.files,
    folders: type === 'folder' ? workspace.folders.map((item) => item.id === id ? { ...item, path, name: info?.name ?? item.name, fileCount: info?.fileCount ?? item.fileCount, valid: true, deleted: false, lastCheckedAt: Date.now() } : item) : workspace.folders,
    containers: type === 'container' ? (workspace.containers ?? []).map((item) => item.id === id ? { ...item, path, name: info?.name ?? item.name, folderCount: info?.fileCount ?? item.folderCount, valid: true, deleted: false } : item) : workspace.containers
  })) })),
  toggleFavorite: (type, id) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => ({
    ...workspace,
    files: type === 'file' ? workspace.files.map((item) => item.id === id ? { ...item, favorite: !item.favorite } : item) : workspace.files,
    folders: type === 'folder' ? workspace.folders.map((item) => item.id === id ? { ...item, favorite: !item.favorite } : item) : workspace.folders,
    containers: type === 'container' ? (workspace.containers ?? []).map((item) => item.id === id ? { ...item, favorite: !item.favorite } : item) : workspace.containers
  })) })),
  addRule: (rule) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => ({ ...workspace, rules: [...(workspace.rules ?? []), rule] })) })),
  removeRule: (id) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => ({ ...workspace, rules: (workspace.rules ?? []).filter((rule) => rule.id !== id) })) })),
  rememberClassification: (key, targetId) => set((state) => ({ workspaces: mapWorkspace(state.workspaces, state.activeWorkspaceId, (workspace) => ({ ...workspace, classificationMemory: { ...(workspace.classificationMemory ?? {}), [key.toLowerCase()]: targetId } })) }))
}))

let persistTimer: ReturnType<typeof setTimeout> | undefined
useAppStore.subscribe((state) => {
  if (!state.hydrated) return
  clearTimeout(persistTimer)
  persistTimer = setTimeout(() => {
    const { version, activeWorkspaceId, workspaces, settings } = useAppStore.getState()
    void window.fileCanvas.saveState({ version, activeWorkspaceId, workspaces, settings, history: useAppStore.getState().history })
  }, 350)
})

export const currentWorkspace = (state: State) => state.workspaces.find((workspace) => workspace.id === state.activeWorkspaceId) ?? state.workspaces[0]
