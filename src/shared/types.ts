export type Point = { x: number; y: number }
export type ViewMode = 'canvas' | 'list'
export type FilterKind = 'all' | 'files' | 'folders' | 'containers'

export type FileCard = {
  id: string
  path: string
  name: string
  extension: string
  size: number
  modifiedAt: number
  valid: boolean
  position: Point
  tags?: string[]
  favorite?: boolean
  deleted?: boolean
}

export type FolderModule = {
  id: string
  path: string
  name: string
  fileCount: number
  valid: boolean
  position: Point
  size: { width: number; height: number }
  containerId?: string | null
  tags?: string[]
  favorite?: boolean
  lastCheckedAt?: number
  deleted?: boolean
}

export type SuperContainer = {
  id: string
  name: string
  path: string
  valid: boolean
  folderCount: number
  position: Point
  size: { width: number; height: number }
  tags?: string[]
  favorite?: boolean
  watchEnabled?: boolean
  deleted?: boolean
}

export type WorkspaceView = {
  viewMode: ViewMode
  zoom: number
  snapToGrid: boolean
  search: string
  filterKind: FilterKind
  tagFilter: string
  onlyInvalid: boolean
  sizeFilter?: 'all' | 'small' | 'medium' | 'large'
  modifiedFilter?: 'all' | 'day' | 'week' | 'month'
  onlyFavorites?: boolean
}

export type ClassificationRule = {
  id: string
  name: string
  extension?: string
  nameIncludes?: string
  targetFolderId?: string | null
  newFolderName?: string | null
  enabled: boolean
}

export type Workspace = {
  id: string
  name: string
  createdAt: number
  containers: SuperContainer[]
  folders: FolderModule[]
  files: FileCard[]
  view?: WorkspaceView
  watchEnabled?: boolean
  rules?: ClassificationRule[]
  classificationMemory?: Record<string, string>
  reminderEnabled?: boolean
  reminderThreshold?: number
}

export type AppSettings = {
  baseUrl: string
  model: string
  reduceMotion: boolean
  onboardingDone: boolean
  hasApiKey: boolean
  theme?: 'dark' | 'light' | 'system'
  realDeleteEnabled: boolean
  protectedPaths: string[]
  aiInstructions: string
  reminderEnabled: boolean
  reminderThreshold: number
}

export type OperationRecord = {
  id: string
  action?: 'move' | 'delete'
  kind: 'file' | 'directory'
  workspaceId?: string
  entityId?: string
  from: string
  to?: string
  createdAt: number
  status: 'completed' | 'undone' | 'failed'
  sourceSize?: number
  sourceModifiedAt?: number
  fingerprint?: { size: number; modifiedAt: number; sha256?: string }
}

export type PersistedState = {
  version: 2
  activeWorkspaceId: string
  workspaces: Workspace[]
  settings: AppSettings
  history: OperationRecord[]
}

export type PathInfo = {
  path: string
  name: string
  kind: 'file' | 'directory' | 'missing'
  extension: string
  size: number
  modifiedAt: number
  fileCount: number
  folderCount: number
}

export type ConflictChoice = 'rename' | 'overwrite' | 'skip'
export type MoveConflict = { sourcePath: string; targetPath: string; name: string }
export type MoveResult = { sourcePath: string; targetPath?: string; status: 'moved' | 'skipped' | 'failed'; error?: string }
export type DeleteResult = { path: string; status: 'trashed' | 'failed'; error?: string }
export type UndoResult = { sourcePath: string; targetPath?: string; status: 'moved' | 'restored' | 'failed'; error?: string; entityId?: string; kind?: 'file' | 'directory' } | { conflict: MoveConflict }

export type AiSuggestion = {
  fileId: string
  targetFolderId: string | null
  newFolderName: string | null
  reason: string
  confidence: number
  selected: boolean
  suggestedTags?: string[]
}

export type AiFolderSuggestion = {
  folderId: string
  targetContainerId: string | null
  newContainerName: string | null
  newContainerPath?: string[]
  reason: string
  confidence: number
  selected: boolean
  suggestedTags?: string[]
}

export type AiClassificationResult = {
  fileSuggestions: AiSuggestion[]
  folderSuggestions: AiFolderSuggestion[]
}

export type AiFolderInput = {
  id: string
  name: string
  parentName: string
  childItems: Array<{ name: string; extension: string; size: number; kind: 'file' | 'directory' }>
}

export type DirectoryChild = PathInfo & { hasChildren: boolean }
export type PreviewResult = { path: string; kind: 'image' | 'pdf' | 'text' | 'media' | 'metadata'; mimeType: string; data?: string; text?: string; size: number; name: string }
export type MediaMetadata = { path: string; mimeType: string; size: number; modifiedAt: number; durationMs?: number; width?: number; height?: number; codec?: string }
export type DuplicateItem = { path: string; name: string; size: number; modifiedAt: number; hash?: string }
export type DuplicateGroup = { key: string; size: number; items: DuplicateItem[] }

export type AiFileInput = Pick<FileCard, 'id' | 'path' | 'name' | 'extension' | 'size'>

export type FileCanvasApi = {
  getDroppedPath(file: File): string
  selectDirectory(): Promise<string | null>
  selectFile(): Promise<string | null>
  getDesktopPath(): Promise<string>
  inspectPaths(paths: string[]): Promise<PathInfo[]>
  createDirectory(parentPath: string, name: string): Promise<PathInfo>
  checkMoveConflicts(sourcePaths: string[], targetDir: string): Promise<MoveConflict[]>
  moveFiles(sourcePaths: string[], targetDir: string, choices: Record<string, ConflictChoice>, context?: { workspaceId?: string; entityId?: string }): Promise<MoveResult[]>
  moveDirectory(sourcePath: string, targetParent: string, context?: { workspaceId?: string; entityId?: string }): Promise<PathInfo>
  deletePath(path: string, kind: 'file' | 'directory', context?: { workspaceId?: string; entityId?: string }): Promise<DeleteResult>
  listDirectoryChildren(path: string): Promise<DirectoryChild[]>
  readPreview(path: string): Promise<PreviewResult>
  getMediaMetadata(path: string): Promise<MediaMetadata>
  openPath(path: string): Promise<{ ok: boolean; message?: string }>
  hashFile(path: string): Promise<string>
  scanDuplicates(paths: string[]): Promise<DuplicateGroup[]>
  startWorkspaceWatcher(workspaceId: string, paths: string[]): Promise<void>
  stopWorkspaceWatcher(workspaceId: string): Promise<void>
  onWatcherEvent(callback: (event: { workspaceId: string; path: string; kind: 'created' | 'changed' | 'deleted' }) => void): () => void
  listHistory(): Promise<OperationRecord[]>
  undoOperation(id: string): Promise<UndoResult>
  undoLast(): Promise<UndoResult | null>
  loadState(): Promise<PersistedState>
  saveState(state: PersistedState): Promise<void>
  exportBackup(state: PersistedState): Promise<{ ok: boolean; path?: string; message?: string }>
  importBackup(): Promise<PersistedState | null>
  saveApiKey(key: string): Promise<void>
  testAi(settings: Pick<AppSettings, 'baseUrl' | 'model'>): Promise<{ ok: boolean; message: string }>
  classify(files: AiFileInput[], folders: AiFolderInput[], containers: Pick<SuperContainer, 'id' | 'name'>[], settings: Pick<AppSettings, 'baseUrl' | 'model' | 'aiInstructions'>, memory?: Record<string, string>): Promise<AiClassificationResult>
}
