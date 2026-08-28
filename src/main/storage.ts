import { app, safeStorage } from 'electron'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { PersistedState, Workspace, WorkspaceView } from '../shared/types'
import { isPersistedState } from '../shared/validation'

const defaultView = (): WorkspaceView => ({ viewMode: 'canvas', zoom: 1, snapToGrid: true, search: '', filterKind: 'all', tagFilter: '', onlyInvalid: false, onlyFavorites: false, sizeFilter: 'all', modifiedFilter: 'all' })

export const defaultState = (): PersistedState => {
  const id = crypto.randomUUID()
  return {
    version: 2,
    activeWorkspaceId: id,
    workspaces: [{ id, name: '我的工作区', createdAt: Date.now(), containers: [], folders: [], files: [], view: defaultView(), watchEnabled: false }],
    settings: {
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      model: 'qwen3.7',
      reduceMotion: false,
      onboardingDone: false,
      hasApiKey: false, theme: 'dark', realDeleteEnabled: false,
      protectedPaths: [], aiInstructions: '', reminderEnabled: true, reminderThreshold: 10
    }, history: []
  }
}

function migrateState(raw: unknown): PersistedState {
  const fallback = defaultState()
  const source = raw as { activeWorkspaceId: string; workspaces: Workspace[]; settings: Partial<PersistedState['settings']>; history?: PersistedState['history'] }
  const sourceWorkspaces = Array.isArray(source.workspaces) && source.workspaces.length ? source.workspaces : fallback.workspaces
  return {
    version: 2,
    activeWorkspaceId: sourceWorkspaces.some((workspace) => workspace.id === source.activeWorkspaceId) ? source.activeWorkspaceId : sourceWorkspaces[0]?.id ?? fallback.activeWorkspaceId,
    workspaces: sourceWorkspaces.map((workspace: Workspace) => ({
      ...workspace,
      containers: (workspace.containers ?? []).map((container) => ({ ...container, path: container.path ?? '', valid: Boolean(container.path && container.valid), folderCount: container.folderCount ?? 0, tags: container.tags ?? [], favorite: container.favorite ?? false, watchEnabled: container.watchEnabled ?? false, deleted: container.deleted ?? false })),
      folders: (workspace.folders ?? []).map((folder) => ({ ...folder, tags: folder.tags ?? [], favorite: folder.favorite ?? false, containerId: folder.containerId ?? null, lastCheckedAt: folder.lastCheckedAt ?? 0, deleted: folder.deleted ?? false })),
      files: (workspace.files ?? []).map((file) => ({ ...file, tags: file.tags ?? [], favorite: file.favorite ?? false, deleted: file.deleted ?? false })),
      view: { ...defaultView(), ...(workspace.view ?? {}), onlyFavorites: workspace.view?.onlyFavorites ?? false, sizeFilter: workspace.view?.sizeFilter ?? 'all', modifiedFilter: workspace.view?.modifiedFilter ?? 'all' },
      watchEnabled: workspace.watchEnabled ?? false,
      rules: Array.isArray(workspace.rules) ? workspace.rules : [],
      classificationMemory: workspace.classificationMemory ?? {},
      reminderEnabled: workspace.reminderEnabled ?? true,
      reminderThreshold: workspace.reminderThreshold ?? 10
    })),
    settings: {
      ...fallback.settings,
      ...source.settings,
      theme: source.settings.theme ?? 'dark',
      realDeleteEnabled: source.settings.realDeleteEnabled ?? false,
      protectedPaths: Array.isArray(source.settings.protectedPaths) ? source.settings.protectedPaths : [],
      aiInstructions: typeof source.settings.aiInstructions === 'string' ? source.settings.aiInstructions : '',
      reminderEnabled: source.settings.reminderEnabled ?? true,
      reminderThreshold: Number(source.settings.reminderThreshold) > 0 ? Number(source.settings.reminderThreshold) : 10
    },
    history: Array.isArray(source.history) ? source.history.slice(-200) : []
  }
}

const statePath = () => path.join(app.getPath('userData'), 'state.json')
const keyPath = () => path.join(app.getPath('userData'), 'credential.bin')

export async function loadState(): Promise<PersistedState> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(statePath(), 'utf8'))
    if (!isPersistedState(parsed)) throw new Error('unsupported state')
    const migrated = migrateState(parsed)
    migrated.settings.hasApiKey = await hasApiKey()
    return migrated
  } catch { return defaultState() }
}

export async function saveState(state: PersistedState): Promise<void> {
  if (state.version !== 2 || !Array.isArray(state.workspaces)) throw new Error('状态格式无效')
  const clean = structuredClone(state)
  clean.settings.hasApiKey = await hasApiKey()
  await fs.mkdir(path.dirname(statePath()), { recursive: true })
  const temporary = `${statePath()}.tmp`
  await fs.writeFile(temporary, JSON.stringify(clean, null, 2), 'utf8')
  await fs.rename(temporary, statePath())
}

export async function saveApiKey(key: string): Promise<void> {
  if (!key.trim()) throw new Error('API 密钥不能为空')
  if (!safeStorage.isEncryptionAvailable()) throw new Error('当前系统无法安全加密密钥')
  await fs.mkdir(path.dirname(keyPath()), { recursive: true })
  await fs.writeFile(keyPath(), safeStorage.encryptString(key.trim()))
}

export async function hasApiKey(): Promise<boolean> {
  try { await fs.access(keyPath()); return true } catch { return false }
}

export async function readApiKey(): Promise<string> {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('当前系统无法解密密钥')
  try { return safeStorage.decryptString(await fs.readFile(keyPath())) } catch { throw new Error('请先在设置中保存 API 密钥') }
}
