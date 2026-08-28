import { DndContext, DragEndEvent, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { AnimatePresence, motion, MotionConfig } from 'framer-motion'
import { Boxes, Check, ChevronDown, ChevronRight, Copy, Download, Eye, FileSearch, FolderPlus, Grid2X2, Keyboard, LayoutGrid, Link2, List, ListChecks, LoaderCircle, PanelRight, Plus, Redo2, RefreshCw, Search, Settings, ShieldCheck, SlidersHorizontal, Sparkles, Star, Trash2, Upload, X, ZoomIn, ZoomOut } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { AiClassificationResult, AiFolderInput, AiSuggestion, ClassificationRule, ConflictChoice, DuplicateGroup, FileCard, FolderModule, MediaMetadata, MoveConflict, PathInfo, PersistedState, PreviewResult, SuperContainer, UndoResult, ViewMode } from '../../shared/types'
import { DirectoryTree, FileCardView, FolderView, ListItem, PreviewContent, SuperContainerView, formatBytes } from './components'
import { currentWorkspace, useAppStore } from './store'

type Toast = { id: string; text: string; kind: 'success' | 'error' | 'info' }
type ConflictPrompt = { conflicts: MoveConflict[]; resolve(choices: Record<string, ConflictChoice>): void }
type ConfirmRequest = { title: string; message: string; confirmLabel: string; resolve(value: boolean): void }
type Selection = { type: 'file' | 'folder' | 'container'; id: string }
type TaskRecord = { id: string; label: string; kind: 'move' | 'delete' | 'rule' | 'backup' | 'repair'; status: 'queued' | 'running' | 'completed' | 'failed'; progress: number; error?: string; createdAt: number }
const SUPER_CONTAINER_CAPACITY = 8
const pathJoin = (parent: string, name: string) => `${parent.replace(/[\\/]+$/, '')}\\${name}`

function Modal({ title, children, onClose, wide = false }: { title: string; children: React.ReactNode; onClose(): void; wide?: boolean }) {
  return <motion.div className="modal-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
    <motion.div className={`modal ${wide ? 'wide' : ''}`} initial={{ opacity: 0, y: 18, scale: .97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: .98 }}>
      <div className="modal-title"><h2>{title}</h2><button className="icon-button" onClick={onClose}><X size={18} /></button></div>
      {children}
    </motion.div>
  </motion.div>
}

function ConfirmDialog({ request }: { request: ConfirmRequest }) {
  return <Modal title={request.title} onClose={() => request.resolve(false)}><p className="modal-lead confirm-message">{request.message}</p><div className="modal-actions"><button className="secondary" onClick={() => request.resolve(false)}>取消</button><button className="primary" onClick={() => request.resolve(true)}>{request.confirmLabel}</button></div></Modal>
}

function ConflictDialog({ prompt, onCancel, confirm }: { prompt: ConflictPrompt; onCancel(): void; confirm(message: string): Promise<boolean> }) {
  const [choices, setChoices] = useState<Record<string, ConflictChoice>>(() => Object.fromEntries(prompt.conflicts.map((item) => [item.sourcePath, 'rename'])))
  const submit = async () => {
    if (Object.values(choices).includes('overwrite') && !await confirm('覆盖会永久删除目标目录中的同名文件。确定继续吗？')) return
    prompt.resolve(choices); onCancel()
  }
  return <Modal title="发现同名文件" onClose={() => { prompt.resolve({}); onCancel() }} wide>
    <p className="modal-lead">为每个冲突选择处理方式。默认保留两个文件并自动编号。</p>
    <div className="conflict-list">{prompt.conflicts.map((item) => <div className="conflict-row" key={item.sourcePath}>
      <span title={item.targetPath}>{item.name}</span>
      <select value={choices[item.sourcePath]} onChange={(event) => setChoices({ ...choices, [item.sourcePath]: event.target.value as ConflictChoice })}>
        <option value="rename">保留两者</option><option value="skip">跳过</option><option value="overwrite">覆盖旧文件</option>
      </select>
    </div>)}</div>
    <div className="modal-actions"><button className="secondary" onClick={() => { prompt.resolve({}); onCancel() }}>取消</button><button className="primary" onClick={submit}>继续移动</button></div>
  </Modal>
}

export default function App() {
  const state = useAppStore()
  const workspace = useAppStore(currentWorkspace)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
  const canvasRef = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [toasts, setToasts] = useState<Toast[]>([])
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [folderOpen, setFolderOpen] = useState(false)
  const [containerOpen, setContainerOpen] = useState(false)
  const [aiOpen, setAiOpen] = useState(false)
  const [suggestions, setSuggestions] = useState<AiClassificationResult>({ fileSuggestions: [], folderSuggestions: [] })
  const [busy, setBusy] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const [conflictPrompt, setConflictPrompt] = useState<ConflictPrompt | null>(null)
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null)
  const [preview, setPreview] = useState<PreviewResult | null>(null)
  const [duplicates, setDuplicates] = useState<DuplicateGroup[]>([])
  const [duplicatesOpen, setDuplicatesOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [inspectorOpen, setInspectorOpen] = useState(true)
  const [filterOpen, setFilterOpen] = useState(false)
  const [selectedEntity, setSelectedEntity] = useState<Selection | null>(null)
  const [taskOpen, setTaskOpen] = useState(false)
  const [tasks, setTasks] = useState<TaskRecord[]>([])
  const [rulesOpen, setRulesOpen] = useState(false)
  const [batchTagOpen, setBatchTagOpen] = useState(false)
  const [batchMoveOpen, setBatchMoveOpen] = useState(false)
  const [reminderShown, setReminderShown] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)

  const askConfirm = (message: string, title = '请确认', confirmLabel = '确认') => new Promise<boolean>((resolve) => {
    setConfirmRequest({ title, message, confirmLabel, resolve: (value) => { setConfirmRequest(null); resolve(value) } })
  })
  const startTask = (label: string, kind: TaskRecord['kind']) => {
    const task: TaskRecord = { id: crypto.randomUUID(), label, kind, status: 'queued', progress: 0, createdAt: Date.now() }
    setTasks((items) => [task, ...items].slice(0, 100))
    setTasks((items) => items.map((item) => item.id === task.id ? { ...item, status: 'running' } : item))
    return task.id
  }
  const finishTask = (id: string, status: 'completed' | 'failed', error?: string) => setTasks((items) => items.map((item) => item.id === id ? { ...item, status, progress: status === 'completed' ? 100 : item.progress, error } : item))
  const progressTask = (id: string, progress: number) => setTasks((items) => items.map((item) => item.id === id ? { ...item, progress } : item))

  const view = { viewMode: 'canvas' as ViewMode, zoom: 1, snapToGrid: true, search: '', filterKind: 'all' as const, tagFilter: '', onlyInvalid: false, onlyFavorites: false, ...(workspace.view ?? {}), sizeFilter: workspace.view?.sizeFilter ?? 'all' as const, modifiedFilter: workspace.view?.modifiedFilter ?? 'all' as const }
  const query = view.search.trim().toLowerCase()
  const now = Date.now()
  const matchesSize = (size: number) => view.sizeFilter === 'all' || view.sizeFilter === 'small' && size <= 1024 * 1024 || view.sizeFilter === 'medium' && size > 1024 * 1024 && size <= 100 * 1024 * 1024 || view.sizeFilter === 'large' && size > 100 * 1024 * 1024
  const matchesModified = (modifiedAt: number) => view.modifiedFilter === 'all' || view.modifiedFilter === 'day' && now - modifiedAt <= 86_400_000 || view.modifiedFilter === 'week' && now - modifiedAt <= 7 * 86_400_000 || view.modifiedFilter === 'month' && now - modifiedAt <= 31 * 86_400_000
  const matches = (name: string, path: string, tags: string[] = []) => !query && !view.tagFilter ? true : `${name} ${path} ${tags.join(' ')}`.toLowerCase().includes(query || view.tagFilter.toLowerCase())
  const visibleFiles = useMemo(() => workspace.files.filter((file) => (!file.deleted || view.onlyInvalid) && (!view.onlyFavorites || file.favorite) && matches(file.name, file.path, file.tags) && (!view.onlyInvalid || !file.valid) && matchesSize(file.size) && matchesModified(file.modifiedAt) && (view.filterKind === 'all' || view.filterKind === 'files') && (!view.tagFilter || file.tags?.some((tag) => tag.toLowerCase() === view.tagFilter.toLowerCase()))), [workspace.files, query, view.filterKind, view.onlyInvalid, view.onlyFavorites, view.tagFilter, view.sizeFilter, view.modifiedFilter])
  const visibleFolders = useMemo(() => workspace.folders.filter((folder) => (!folder.deleted || view.onlyInvalid) && (!view.onlyFavorites || folder.favorite) && matches(folder.name, folder.path, folder.tags) && (!view.onlyInvalid || !folder.valid) && (view.filterKind === 'all' || view.filterKind === 'folders') && (!view.tagFilter || folder.tags?.some((tag) => tag.toLowerCase() === view.tagFilter.toLowerCase()))), [workspace.folders, query, view.filterKind, view.onlyInvalid, view.onlyFavorites, view.tagFilter])
  const visibleContainers = useMemo(() => (workspace.containers ?? []).filter((container) => (!container.deleted || view.onlyInvalid) && (!view.onlyFavorites || container.favorite) && matches(container.name, container.path, container.tags) && (!view.onlyInvalid || !container.valid) && (view.filterKind === 'all' || view.filterKind === 'containers') && (!view.tagFilter || container.tags?.some((tag) => tag.toLowerCase() === view.tagFilter.toLowerCase()))), [workspace.containers, query, view.filterKind, view.onlyInvalid, view.onlyFavorites, view.tagFilter])
  const selectedFile = selectedEntity?.type === 'file' ? workspace.files.find((item) => item.id === selectedEntity.id) : undefined
  const selectedFolder = selectedEntity?.type === 'folder' ? workspace.folders.find((item) => item.id === selectedEntity.id) : undefined
  const selectedContainer = selectedEntity?.type === 'container' ? (workspace.containers ?? []).find((item) => item.id === selectedEntity.id) : undefined

  const snap = (value: number) => view.snapToGrid ? Math.round(value / 20) * 20 : Math.round(value)

  useEffect(() => { void state.hydrate() }, [])
  useEffect(() => {
    if (!state.hydrated || reminderShown || !state.settings.reminderEnabled) return
    const threshold = Math.max(1, state.settings.reminderThreshold || 10)
    const pending = workspace.files.filter((file) => !file.deleted).length
    if (pending >= threshold) { setReminderShown(true); notify(`待分类文件已达到 ${pending} 个，可以使用 AI 分类或规则整理`, 'info') }
  }, [state.hydrated, workspace.id, workspace.files.length, state.settings.reminderEnabled, state.settings.reminderThreshold, reminderShown])
  useEffect(() => setSelected([]), [state.activeWorkspaceId])
  useEffect(() => setReminderShown(false), [workspace.id])
  useEffect(() => {
    const unsubscribe = window.fileCanvas.onWatcherEvent(async (event) => {
      if (event.workspaceId !== state.activeWorkspaceId) return
      const info = (await window.fileCanvas.inspectPaths([event.path]))[0]
      if (info?.kind === 'file' && event.kind === 'created') addPathInfos([info], { x: 80, y: 100 })
      else if (info?.kind === 'file' && event.kind === 'changed') state.markPathStatus(event.path, true)
      else if (info?.kind === 'missing' || event.kind === 'deleted') state.markPathStatus(event.path, false)
    })
    return unsubscribe
  }, [state.activeWorkspaceId])
  useEffect(() => {
    if (!state.hydrated || !workspace.watchEnabled) return
    const paths = [...workspace.folders.filter((folder) => folder.valid).map((folder) => folder.path), ...(workspace.containers ?? []).filter((container) => container.valid).map((container) => container.path)]
    void window.fileCanvas.startWorkspaceWatcher(workspace.id, paths)
    return () => { void window.fileCanvas.stopWorkspaceWatcher(workspace.id) }
  }, [state.hydrated, workspace.id, workspace.watchEnabled, workspace.folders, workspace.containers])
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const editing = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable
      if (event.key === 'Escape') { setPreview(null); setAiOpen(false); setDuplicatesOpen(false); setHistoryOpen(false); setConflictPrompt(null); if (confirmRequest) confirmRequest.resolve(false); return }
      if (editing && !(event.ctrlKey && event.key.toLowerCase() === 'k')) return
      if (event.ctrlKey && event.key.toLowerCase() === 'k') { event.preventDefault(); searchRef.current?.focus(); return }
      if (event.ctrlKey && event.key.toLowerCase() === 'a') { event.preventDefault(); setSelected(visibleFiles.map((file) => file.id)); return }
      if (event.ctrlKey && event.key.toLowerCase() === 'z') { event.preventDefault(); void undo(); return }
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'f') { event.preventDefault(); setFolderOpen(true); return }
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'b') { event.preventDefault(); setContainerOpen(true) }
      if (event.key === 'Delete') {
        event.preventDefault()
        const fileIds = selected.length ? selected : selectedEntity?.type === 'file' && selectedEntity.id ? [selectedEntity.id] : []
        if (fileIds.length) {
          const realDelete = state.settings.realDeleteEnabled
          const message = realDelete ? `确认将选中的 ${fileIds.length} 个文件移入 Windows 回收站？` : `将选中的 ${fileIds.length} 个文件移入待处理区？`
          void askConfirm(message, realDelete ? '删除到回收站' : '移入待处理区', realDelete ? '移入回收站' : '确认').then(async (ok) => {
            if (!ok) return
            if (!realDelete) { state.removeFiles(fileIds); setSelected([]); setSelectedEntity(null); notify('文件已移入待分类区'); return }
            for (const id of fileIds) await deleteEntity('file', id, true)
          })
        }
        else if (selectedEntity?.type === 'folder') void deleteEntity('folder', selectedEntity.id)
        else if (selectedEntity?.type === 'container') void deleteEntity('container', selectedEntity.id)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [visibleFiles, workspace.id, confirmRequest, selected, selectedEntity, state.settings.realDeleteEnabled])

  const notify = (text: string, kind: Toast['kind'] = 'info') => {
    const id = crypto.randomUUID(); setToasts((items) => [...items, { id, text, kind }])
    setTimeout(() => setToasts((items) => items.filter((item) => item.id !== id)), 3300)
  }

  const openPreview = async (path: string) => {
    try { setBusy(true); setPreview(await window.fileCanvas.readPreview(path)) } catch (error) { notify(error instanceof Error ? error.message : '无法预览文件', 'error') } finally { setBusy(false) }
  }
  const saveSelectedTags = (tags: string[]) => { if (selectedEntity) state.updateTags(selectedEntity.type, selectedEntity.id, tags) }
  const openSystemPath = async (path: string) => { const result = await window.fileCanvas.openPath(path); if (!result.ok) notify(result.message ?? '无法打开路径', 'error') }
  const runDuplicates = async () => {
    const roots = [...new Set([...(workspace.containers ?? []).filter((item) => item.valid).map((item) => item.path), ...workspace.folders.filter((item) => item.valid).map((item) => item.path)])]
    if (!roots.length) { notify('没有可扫描的已关联目录'); return }
    setBusy(true); setDuplicatesOpen(true)
    try { setDuplicates(await window.fileCanvas.scanDuplicates(roots)) } catch (error) { notify(error instanceof Error ? error.message : '重复文件扫描失败', 'error') } finally { setBusy(false) }
  }

  const folderAt = (info: PathInfo, position?: { x: number; y: number }, containerId?: string | null): FolderModule => ({
    id: crypto.randomUUID(), path: info.path, name: info.name, fileCount: info.fileCount, valid: true,
    position: position ?? { x: 100 + workspace.folders.length * 28, y: 110 + workspace.folders.length * 24 }, size: { width: 270, height: 158 }, containerId: containerId ?? null
  })

  const containerAt = (info: PathInfo, position?: { x: number; y: number }): SuperContainer => ({
    id: crypto.randomUUID(), name: info.name, path: info.path, valid: true, folderCount: info.folderCount,
    position: position ?? (() => {
      const occupiedRight = workspace.folders.filter((folder) => !folder.containerId).reduce((right, folder) => Math.max(right, (folder.position?.x ?? 0) + (folder.size?.width ?? 270)), 0)
      const index = (workspace.containers ?? []).length
      return occupiedRight + 40 <= 820 ? { x: Math.max(40, occupiedRight + 40), y: 80 } : { x: 40, y: 90 + (index % 2) * 460 }
    })(), size: { width: 820, height: 400 }
  })

  const addPathInfos = (infos: PathInfo[], origin: { x: number; y: number }) => {
    const files: FileCard[] = []
    infos.forEach((info, index) => {
      if (info.kind === 'directory') {
        state.addFolder(folderAt(info, { x: origin.x + index * 18, y: origin.y + index * 16 }))
      }
      if (info.kind === 'file') files.push({ id: crypto.randomUUID(), path: info.path, name: info.name, extension: info.extension, size: info.size, modifiedAt: info.modifiedAt, valid: true, position: { x: origin.x + index * 18, y: origin.y + index * 16 } })
    })
    if (files.length) state.addFiles(files)
    notify(`已加入 ${infos.filter((item) => item.kind !== 'missing').length} 项`, 'success')
  }

  const onExternalDrop = async (event: React.DragEvent) => {
    event.preventDefault()
    const paths = Array.from(event.dataTransfer.files).map((file) => window.fileCanvas.getDroppedPath(file)).filter(Boolean)
    if (!paths.length) return
    try {
      const rect = canvasRef.current?.getBoundingClientRect()
      const origin = { x: Math.max(30, (event.clientX - (rect?.left ?? 0)) / view.zoom), y: Math.max(70, (event.clientY - (rect?.top ?? 0)) / view.zoom) }
      addPathInfos(await window.fileCanvas.inspectPaths(paths), origin)
    } catch (error) { notify(error instanceof Error ? error.message : '无法读取拖入项目', 'error') }
  }

  const requestConflictChoices = (conflicts: MoveConflict[]) => new Promise<Record<string, ConflictChoice>>((resolve) => setConflictPrompt({ conflicts, resolve }))

  const moveToFolder = async (fileIds: string[], folder: FolderModule): Promise<boolean> => {
    const latest = currentWorkspace(useAppStore.getState())
    const files = latest.files.filter((file) => fileIds.includes(file.id) && file.valid)
    if (!files.length) return false
    const taskId = startTask(`移动 ${files.length} 个文件到“${folder.name}”`, 'move')
    try {
      let choices: Record<string, ConflictChoice> = {}
      const conflicts = await window.fileCanvas.checkMoveConflicts(files.map((file) => file.path), folder.path)
      if (conflicts.length) choices = await requestConflictChoices(conflicts)
      if (conflicts.length && !Object.keys(choices).length) { finishTask(taskId, 'failed', '用户取消冲突处理'); return false }
      setBusy(true)
      const results = await window.fileCanvas.moveFiles(files.map((file) => file.path), folder.path, choices, { workspaceId: workspace.id })
      const moved = results.filter((result) => result.status === 'moved')
      const movedIds = files.filter((file) => moved.some((result) => result.sourcePath.toLowerCase() === file.path.toLowerCase())).map((file) => file.id)
      state.removeFiles(movedIds)
      setSelected((items) => items.filter((id) => !movedIds.includes(id)))
      const refreshed = (await window.fileCanvas.inspectPaths([folder.path]))[0]
      if (refreshed?.kind === 'directory') state.addFolder({ ...folder, fileCount: refreshed.fileCount, valid: true })
      const failures = results.filter((result) => result.status === 'failed').length
      progressTask(taskId, Math.round((moved.length / Math.max(files.length, 1)) * 100))
      if (failures) finishTask(taskId, 'failed', `${failures} 个文件移动失败`); else finishTask(taskId, 'completed')
      notify(failures ? `${moved.length} 个已移动，${failures} 个失败` : `已移动 ${moved.length} 个文件`, failures ? 'error' : 'success')
      return failures === 0
    } catch (error) { finishTask(taskId, 'failed', error instanceof Error ? error.message : '移动失败'); notify(error instanceof Error ? error.message : '移动失败', 'error'); return false } finally { setBusy(false) }
  }

  const moveFolderToContainer = async (folder: FolderModule, targetContainer: SuperContainer, _layoutIndex: number, askConfirmation = true): Promise<boolean> => {
    if (!targetContainer.valid || !targetContainer.path) { notify('目标大大模块没有有效的真实路径', 'error'); return false }
    if (folder.containerId === targetContainer.id) { notify(`“${folder.name}”已经在这个大大文件夹中`, 'info'); return true }
    const latest = currentWorkspace(useAppStore.getState())
    const occupantCount = latest.folders.filter((item) => item.containerId === targetContainer.id && !item.deleted && item.id !== folder.id).length
    if (occupantCount >= SUPER_CONTAINER_CAPACITY) { notify(`“${targetContainer.name}”的 8 个收纳格已经放满`, 'error'); return false }
    if (askConfirmation && !await askConfirm(`把真实文件夹“${folder.name}”移动到“${targetContainer.name}”里面？`, '移动真实文件夹', '确认移动')) return false
    const sourceContainer = folder.containerId ? (currentWorkspace(useAppStore.getState()).containers ?? []).find((item) => item.id === folder.containerId) : undefined
    const taskId = startTask(`移动文件夹“${folder.name}”`, 'move')
    setBusy(true)
    try {
      const alreadyInside = folder.path.toLowerCase().startsWith(`${targetContainer.path.toLowerCase()}\\`)
      const info = alreadyInside ? (await window.fileCanvas.inspectPaths([folder.path]))[0] : await window.fileCanvas.moveDirectory(folder.path, targetContainer.path, { workspaceId: workspace.id, entityId: folder.id })
      state.updateFolderLocation(folder.id, info.path, info.name, targetContainer.id, 18 + (occupantCount % 4) * 197, 16 + Math.floor(occupantCount / 4) * 156, info.fileCount)
      const refreshed = (await window.fileCanvas.inspectPaths([targetContainer.path]))[0]
      if (refreshed?.kind === 'directory') state.addContainer({ ...targetContainer, folderCount: refreshed.folderCount, valid: true })
      if (sourceContainer && sourceContainer.id !== targetContainer.id && sourceContainer.path) {
        const sourceRefreshed = (await window.fileCanvas.inspectPaths([sourceContainer.path]))[0]
        if (sourceRefreshed?.kind === 'directory') state.addContainer({ ...sourceContainer, folderCount: sourceRefreshed.folderCount, valid: true })
      }
      finishTask(taskId, 'completed')
      notify(`真实文件夹已移动到“${targetContainer.name}”`, 'success')
      return true
    } catch (error) { finishTask(taskId, 'failed', error instanceof Error ? error.message : '移动文件夹失败'); notify(error instanceof Error ? error.message : '移动文件夹失败', 'error'); return false } finally { setBusy(false) }
  }

  const deleteEntity = async (type: Selection['type'], id: string, confirmed = false) => {
    const current = currentWorkspace(useAppStore.getState())
    const item = type === 'file' ? current.files.find((entry) => entry.id === id) : type === 'folder' ? current.folders.find((entry) => entry.id === id) : (current.containers ?? []).find((entry) => entry.id === id)
    if (!item) return
    if (!state.settings.realDeleteEnabled) {
      const label = type === 'file' ? `将文件“${item.name}”移入待分类区？` : type === 'folder' ? `取消文件夹模块“${item.name}”的关联？真实文件夹不会被删除。` : `取消大大文件夹“${item.name}”的关联？真实目录及内容不会被删除。`
      if (!confirmed && !await askConfirm(label, type === 'file' ? '移入待分类区' : '取消关联', type === 'file' ? '移入待分类区' : '取消关联')) return
      if (type === 'file') state.removeFiles([id]); else if (type === 'folder') state.removeFolder(id); else state.removeContainer(id)
      setSelectedEntity(null); setSelected((value) => value.filter((entry) => entry !== id)); notify(type === 'file' ? '文件已移入待分类区' : '模块关联已取消', 'info'); return
    }
    if (!item.path) { notify('该模块没有真实路径，无法删除', 'error'); return }
    const label = type === 'file' ? `文件“${item.name}”` : type === 'folder' ? `文件夹“${item.name}”及其中内容` : `大大文件夹“${item.name}”及其中全部内容`
    if (!confirmed && !await askConfirm(`确认将${label}移入 Windows 回收站？此操作会从原位置移除，但可以尝试通过历史撤回恢复。`, '删除到回收站', '移入回收站')) return
    const taskId = startTask(`删除“${item.name}”`, 'delete')
    setBusy(true)
    try {
      const result = await window.fileCanvas.deletePath(item.path, type === 'file' ? 'file' : 'directory', { workspaceId: workspace.id, entityId: id })
      if (result.status !== 'trashed') throw new Error(result.error ?? '删除失败')
      state.markDeleted(type, id)
      setSelectedEntity(null); setSelected((value) => value.filter((entry) => entry !== id))
      finishTask(taskId, 'completed')
      notify('已移入 Windows 回收站，可从历史记录撤回', 'success')
    } catch (error) { finishTask(taskId, 'failed', error instanceof Error ? error.message : '删除失败'); notify(error instanceof Error ? error.message : '删除失败', 'error') } finally { setBusy(false) }
  }

  const onDragEnd = async (event: DragEndEvent) => {
    setDragActive(false)
    const active = event.active.data.current as { type?: string; fileId?: string; folderId?: string; containerId?: string } | undefined
    if (active?.type === 'file' && active.fileId) {
      const targetContainerId = (event.over?.data.current as { containerId?: string } | undefined)?.containerId
      if (targetContainerId) { notify('大大文件夹只收纳文件夹模块，请先把文件放入普通文件夹', 'info'); return }
      const targetId = (event.over?.data.current as { folderId?: string } | undefined)?.folderId
      if (targetId) {
        const folder = workspace.folders.find((item) => item.id === targetId)
        if (folder && await askConfirm(`将 ${selected.includes(active.fileId) ? selected.length : 1} 个文件移动到“${folder.name}”？`, '移动真实文件', '确认移动')) { const ok = await moveToFolder(selected.includes(active.fileId) ? selected : [active.fileId], folder); if (ok) { const file = workspace.files.find((item) => item.id === active.fileId); if (file) state.rememberClassification(file.extension || file.name, folder.id) } }
      } else {
        const file = workspace.files.find((item) => item.id === active.fileId)
        if (file) state.updateFilePosition(file.id, Math.max(10, snap(file.position.x + event.delta.x / view.zoom)), Math.max(64, snap(file.position.y + event.delta.y / view.zoom)))
      }
    }
    if (active?.type === 'folder' && active.folderId) {
      const folder = workspace.folders.find((item) => item.id === active.folderId)
      const targetContainerId = (event.over?.data.current as { containerId?: string } | undefined)?.containerId
      if (folder && targetContainerId && targetContainerId !== folder.containerId) {
        const count = workspace.folders.filter((item) => item.containerId === targetContainerId).length
        const targetContainer = (workspace.containers ?? []).find((item) => item.id === targetContainerId)
        if (targetContainer) await moveFolderToContainer(folder, targetContainer, count)
      } else if (folder) state.updateFolderPosition(folder.id, Math.max(10, snap(folder.position.x + event.delta.x / view.zoom)), Math.max(folder.containerId ? 8 : 64, snap(folder.position.y + event.delta.y / view.zoom)))
    }
    if (active?.type === 'container' && active.containerId) {
      const container = (workspace.containers ?? []).find((item) => item.id === active.containerId)
      if (container) state.updateContainerPosition(container.id, Math.max(10, snap(container.position.x + event.delta.x / view.zoom)), Math.max(64, snap(container.position.y + event.delta.y / view.zoom)))
    }
  }

  const runAi = async () => {
    const aiFiles = workspace.files.filter((file) => file.valid && !file.deleted)
    const aiFolders = workspace.folders.filter((folder) => folder.valid && !folder.deleted)
    if (!aiFiles.length && !aiFolders.length) { notify('当前工作区没有可分类的文件或文件夹'); return }
    if (!state.settings.hasApiKey) { setSettingsOpen(true); notify('请先保存百炼 API 密钥'); return }
    setBusy(true)
    try {
      const folderInputs: AiFolderInput[] = await Promise.all(aiFolders.slice(0, 100).map(async (folder) => ({
        id: folder.id, name: folder.name, parentName: folder.path.split(/[\\/]/).at(-2) ?? '', childItems: (await window.fileCanvas.listDirectoryChildren(folder.path)).slice(0, 50).filter((item) => item.kind !== 'missing').map((item) => ({ name: item.name, extension: item.extension, size: item.size, kind: item.kind as 'file' | 'directory' }))
      })))
      const result = await window.fileCanvas.classify(aiFiles, folderInputs, (workspace.containers ?? []).filter((container) => container.valid && !container.deleted).map(({ id, name }) => ({ id, name })), state.settings, workspace.classificationMemory ?? {})
      setSuggestions(result); setAiOpen(true)
      if (!result.fileSuggestions.length && !result.folderSuggestions.length) notify('AI 暂时没有给出可用建议')
    } catch (error) { notify(error instanceof Error ? error.message : 'AI 分类失败', 'error') } finally { setBusy(false) }
  }

  const applyAi = async () => {
    const chosenFiles = suggestions.fileSuggestions.filter((item) => item.selected)
    const chosenFolders = suggestions.folderSuggestions.filter((item) => item.selected)
    if (!chosenFiles.length && !chosenFolders.length) { setAiOpen(false); return }
    setAiOpen(false); setBusy(true)
    const created = new Map<string, FolderModule>()
    try {
      const desktop = await window.fileCanvas.getDesktopPath()
      for (const suggestion of chosenFiles) {
        const file = currentWorkspace(useAppStore.getState()).files.find((item) => item.id === suggestion.fileId)
        if (!file) continue
        if (suggestion.suggestedTags?.length) state.updateTags('file', file.id, [...new Set([...(file.tags ?? []), ...suggestion.suggestedTags])].slice(0, 20))
        let folder = currentWorkspace(useAppStore.getState()).folders.find((item) => item.id === suggestion.targetFolderId)
        if (!folder && suggestion.newFolderName) {
          folder = created.get(suggestion.newFolderName)
          if (!folder) {
            const info = await window.fileCanvas.createDirectory(desktop, suggestion.newFolderName)
            folder = folderAt(info); created.set(suggestion.newFolderName, folder); state.addFolder(folder)
          }
        }
        if (folder && await moveToFolder([file.id], folder)) state.rememberClassification(file.extension || file.name, folder.id)
      }
      const createdContainers = new Map<string, SuperContainer>()
      for (const suggestion of chosenFolders) {
        const folder = currentWorkspace(useAppStore.getState()).folders.find((item) => item.id === suggestion.folderId)
        if (!folder) continue
        if (suggestion.suggestedTags?.length) state.updateTags('folder', folder.id, [...new Set([...(folder.tags ?? []), ...suggestion.suggestedTags])].slice(0, 20))
        let container = currentWorkspace(useAppStore.getState()).containers.find((item) => item.id === suggestion.targetContainerId)
        if (!container && (suggestion.newContainerName || suggestion.newContainerPath?.length)) {
          const segments = (suggestion.newContainerPath?.length ? suggestion.newContainerPath : [suggestion.newContainerName ?? 'AI 收纳箱']).map((segment) => segment.trim().replace(/[\\/:*?"<>|]/g, '')).filter(Boolean).slice(0, 5)
          const cacheKey = segments.join('\\')
          container = createdContainers.get(cacheKey)
          if (!container && segments.length) {
            let parent = desktop
            let info: PathInfo | undefined
            for (const segment of segments) {
              const candidate = pathJoin(parent, segment)
              const existing = (await window.fileCanvas.inspectPaths([candidate]))[0]
              info = existing?.kind === 'directory' ? existing : await window.fileCanvas.createDirectory(parent, segment)
              parent = info.path
            }
            if (info) { container = containerAt(info); createdContainers.set(cacheKey, container); state.addContainer(container) }
          }
        }
        if (container) {
          const layoutIndex = currentWorkspace(useAppStore.getState()).folders.filter((item) => item.containerId === container!.id).length
          if (await moveFolderToContainer(folder, container, layoutIndex, false)) state.rememberClassification(`folder:${folder.name}`, container.id)
        }
      }
    } catch (error) { notify(error instanceof Error ? error.message : '应用 AI 分类时发生错误', 'error') } finally { setBusy(false) }
  }

  const applyUndoToState = async (result: UndoResult) => {
    if ('conflict' in result || (result.status !== 'moved' && result.status !== 'restored') || !result.targetPath) return
    const info = (await window.fileCanvas.inspectPaths([result.targetPath]))[0]
    state.restorePath(result.targetPath)
    if (result.status !== 'moved' || !info || info.kind === 'missing') return
    if (result.kind === 'directory' && result.entityId && info.kind === 'directory') {
      const current = currentWorkspace(useAppStore.getState())
      const folder = current.folders.find((item) => item.id === result.entityId)
      if (folder) {
        const container = (current.containers ?? []).find((item) => item.valid && item.path && (result.targetPath!.toLowerCase() === item.path.toLowerCase() || result.targetPath!.toLowerCase().startsWith(`${item.path.toLowerCase()}\\`)))
        state.updateFolderLocation(folder.id, info.path, info.name, container?.id ?? null, folder.position.x, folder.position.y, info.fileCount)
        return
      }
    }
    if (info.kind === 'file') addPathInfos([info], { x: 70, y: 100 })
    if (info.kind === 'directory') state.addFolder(folderAt(info, { x: 70, y: 100 }))
  }

  const undo = async () => {
    try {
      const result = await window.fileCanvas.undoLast()
      if (!result) return notify('本次会话没有可撤销的移动')
      if ('conflict' in result) return notify('原位置已有同名文件，暂时无法撤销', 'error')
      await applyUndoToState(result)
      notify(result.status === 'moved' ? '已撤销最近一次移动' : result.status === 'restored' ? '已从回收站恢复最近删除' : result.error ?? '撤销失败', result.status === 'moved' || result.status === 'restored' ? 'success' : 'error')
    } catch (error) { notify(error instanceof Error ? error.message : '撤销失败', 'error') }
  }

  const detachFolder = async (folder: FolderModule, container: SuperContainer) => {
    const destination = await window.fileCanvas.selectDirectory()
    if (!destination) return
    if (!await askConfirm(`把真实文件夹“${folder.name}”移动到所选位置？`, '移出大大文件夹', '确认移动')) return
    const taskId = startTask(`移出文件夹“${folder.name}”`, 'move')
    setBusy(true)
    try {
      const info = await window.fileCanvas.moveDirectory(folder.path, destination, { workspaceId: workspace.id, entityId: folder.id })
      state.updateFolderLocation(folder.id, info.path, info.name, null, container.position.x + folder.position.x, container.position.y + 70 + folder.position.y, info.fileCount)
      if (container.path) {
        const refreshed = (await window.fileCanvas.inspectPaths([container.path]))[0]
        if (refreshed?.kind === 'directory') state.addContainer({ ...container, folderCount: refreshed.folderCount, valid: true })
      }
      finishTask(taskId, 'completed')
      notify('文件夹已移出大大模块', 'success')
    } catch (error) { finishTask(taskId, 'failed', error instanceof Error ? error.message : '移出失败'); notify(error instanceof Error ? error.message : '移出失败', 'error') } finally { setBusy(false) }
  }

  const repairEntity = async (selection: Selection) => {
    const selectedPath = selection.type === 'file' ? await window.fileCanvas.selectFile() : await window.fileCanvas.selectDirectory()
    if (!selectedPath) return
    const info = (await window.fileCanvas.inspectPaths([selectedPath]))[0]
    const expected = selection.type === 'file' ? 'file' : 'directory'
    if (!info || info.kind !== expected) { notify(`请选择有效的${expected === 'file' ? '文件' : '文件夹'}`, 'error'); return }
    const taskId = startTask(`重新定位${selection.type === 'file' ? '文件' : '文件夹'}“${info.name}”`, 'repair')
    state.updateEntityPath(selection.type, selection.id, info.path, info)
    finishTask(taskId, 'completed')
    notify('路径已重新关联', 'success')
  }

  const applyRules = async () => {
    const rules = (workspace.rules ?? []).filter((rule) => rule.enabled)
    const files = workspace.files.filter((file) => file.valid && !file.deleted)
    const jobs: Array<{ file: FileCard; rule: ClassificationRule }> = []
    for (const file of files) {
      const rule = rules.find((candidate) => (!candidate.extension || file.extension.toLowerCase() === candidate.extension.toLowerCase()) && (!candidate.nameIncludes || file.name.toLowerCase().includes(candidate.nameIncludes.toLowerCase())))
      if (rule) jobs.push({ file, rule })
    }
    if (!jobs.length) { notify('没有匹配当前规则的文件'); return }
    if (!await askConfirm(`按本地规则整理 ${jobs.length} 个文件？确认后会真实移动文件。`, '应用分类规则', '确认整理')) return
    const taskId = startTask(`按规则整理 ${jobs.length} 个文件`, 'rule')
    setBusy(true)
    try {
      const desktop = await window.fileCanvas.getDesktopPath()
      const created = new Map<string, FolderModule>()
      let done = 0
      for (const job of jobs) {
        let folder = job.rule.targetFolderId ? currentWorkspace(useAppStore.getState()).folders.find((item) => item.id === job.rule.targetFolderId) : undefined
        if (!folder && job.rule.newFolderName) {
          folder = created.get(job.rule.newFolderName)
          if (!folder) { const info = await window.fileCanvas.createDirectory(desktop, job.rule.newFolderName); folder = folderAt(info); created.set(job.rule.newFolderName, folder); state.addFolder(folder) }
        }
        if (folder && await moveToFolder([job.file.id], folder)) { state.rememberClassification(job.file.extension || job.file.name, folder.id); done++ }
        progressTask(taskId, Math.round((done / jobs.length) * 100))
      }
      finishTask(taskId, done === jobs.length ? 'completed' : 'failed', done === jobs.length ? undefined : `${jobs.length - done} 个文件未完成`)
      notify(`规则整理完成：${done}/${jobs.length}`, done === jobs.length ? 'success' : 'error')
    } catch (error) { finishTask(taskId, 'failed', error instanceof Error ? error.message : '规则执行失败'); notify(error instanceof Error ? error.message : '规则执行失败', 'error') } finally { setBusy(false) }
  }

  const batchTag = (tags: string[]) => { const ids = selected.length ? selected : selectedEntity?.type === 'file' ? [selectedEntity.id] : []; const current = currentWorkspace(useAppStore.getState()); for (const id of ids) { const file = current.files.find((item) => item.id === id); state.updateTags('file', id, [...new Set([...(file?.tags ?? []), ...tags])].slice(0, 20)) } setBatchTagOpen(false); notify(`已为 ${ids.length} 个文件更新标签`, 'success') }

  const exportBackup = async () => {
    const taskId = startTask('导出工作区备份', 'backup')
    try { const result = await window.fileCanvas.exportBackup({ version: state.version, activeWorkspaceId: state.activeWorkspaceId, workspaces: state.workspaces, settings: { ...state.settings, hasApiKey: false }, history: [] }); if (!result.ok) throw new Error(result.message ?? '导出已取消'); finishTask(taskId, 'completed'); notify(`备份已导出${result.path ? `：${result.path}` : ''}`, 'success') } catch (error) { finishTask(taskId, 'failed', error instanceof Error ? error.message : '导出失败'); notify(error instanceof Error ? error.message : '导出失败', 'error') }
  }
  const importBackup = async () => {
    try {
      const imported = await window.fileCanvas.importBackup()
      if (!imported || !await askConfirm('导入会替换当前工作区布局、规则和界面设置，但不会覆盖 API 密钥。继续吗？', '导入工作区备份', '确认导入')) return
      const currentKey = state.settings.hasApiKey
      state.replaceState({ ...imported, settings: { ...imported.settings, hasApiKey: currentKey } })
      notify('工作区备份已导入，请检查路径有效性', 'success')
    } catch (error) { notify(error instanceof Error ? error.message : '备份导入失败', 'error') }
  }

  if (!state.hydrated) return <div className="splash"><Sparkles size={34} /><span>正在展开文件画布…</span></div>

  return <MotionConfig reducedMotion={state.settings.reduceMotion ? 'always' : 'user'} transition={{ type: 'spring', stiffness: 360, damping: 30 }}>
    <div className={`app-shell theme-${state.settings.theme ?? 'dark'} ${inspectorOpen ? 'has-inspector' : ''} ${dragActive ? 'is-dragging' : ''}`}>
      <aside className="sidebar">
        <div className="brand"><span><LayoutGrid size={21} /></span><div><strong>文件画布</strong><small>File Canvas</small></div></div>
        <div className="sidebar-label">工作区</div>
        <nav>{state.workspaces.map((item) => <button key={item.id} className={`workspace-item ${item.id === state.activeWorkspaceId ? 'active' : ''}`} onClick={() => state.setActive(item.id)} onDoubleClick={() => { const name = window.prompt('重命名工作区', item.name); if (name) state.renameWorkspace(item.id, name) }}><span>{item.name.slice(0, 1)}</span><div><strong>{item.name}</strong><small>{item.files.length} 文件 · {(item.containers ?? []).length} 收纳空间</small></div><ChevronRight size={15} /></button>)}</nav>
        <button className="add-workspace" onClick={state.addWorkspace}><Plus size={16} />新建工作区</button>
        <div className="sidebar-foot"><button onClick={() => setSettingsOpen(true)}><Settings size={17} />设置</button><span>数据仅保存在本机</span></div>
      </aside>

      <main className="main-area">
        <header className="toolbar"><div className="toolbar-title"><p>工作区</p><h1>{workspace.name}</h1></div><div className="toolbar-center"><div className="search-box"><Search size={16} /><input ref={searchRef} value={view.search} onChange={(event) => state.patchView({ search: event.target.value })} placeholder="搜索文件、路径或标签…" /><kbd>Ctrl K</kbd></div><select className="filter-select" value={view.filterKind} onChange={(event) => state.patchView({ filterKind: event.target.value as typeof view.filterKind })}><option value="all">全部</option><option value="files">文件</option><option value="folders">文件夹</option><option value="containers">大大文件夹</option></select></div>{filterOpen && <div className="filter-popover"><label>标签筛选<input value={view.tagFilter} onChange={(event) => state.patchView({ tagFilter: event.target.value })} placeholder="例如：工作" /></label><label>文件大小<select value={view.sizeFilter} onChange={(event) => state.patchView({ sizeFilter: event.target.value as typeof view.sizeFilter })}><option value="all">全部大小</option><option value="small">≤ 1 MB</option><option value="medium">1–100 MB</option><option value="large">&gt; 100 MB</option></select></label><label>修改时间<select value={view.modifiedFilter} onChange={(event) => state.patchView({ modifiedFilter: event.target.value as typeof view.modifiedFilter })}><option value="all">全部时间</option><option value="day">最近一天</option><option value="week">最近一周</option><option value="month">最近一月</option></select></label><label className="filter-check"><input type="checkbox" checked={view.onlyInvalid} onChange={(event) => state.patchView({ onlyInvalid: event.target.checked })} />只看失效路径</label><label className="filter-check"><input type="checkbox" checked={view.onlyFavorites} onChange={(event) => state.patchView({ onlyFavorites: event.target.checked })} />只看收藏</label><label className="filter-check"><input type="checkbox" checked={view.snapToGrid} onChange={(event) => state.patchView({ snapToGrid: event.target.checked })} />拖动时网格吸附</label><button className="secondary compact" onClick={() => state.patchView({ search: '', tagFilter: '', onlyInvalid: false, onlyFavorites: false, sizeFilter: 'all', modifiedFilter: 'all' })}>清除筛选</button></div>}<div className="toolbar-actions">
          <button className="view-button" title="画布视图" onClick={() => state.patchView({ viewMode: 'canvas' })} aria-pressed={view.viewMode === 'canvas'}><Grid2X2 size={16} /></button><button className="view-button" title="列表视图" onClick={() => state.patchView({ viewMode: 'list' })} aria-pressed={view.viewMode === 'list'}><List size={16} /></button>
          <button className="view-button" title="缩小画布" onClick={() => state.patchView({ zoom: Math.max(.6, Number((view.zoom - .1).toFixed(2))) })} disabled={view.viewMode !== 'canvas'}><ZoomOut size={15} /></button><span className="zoom-label">{Math.round(view.zoom * 100)}%</span><button className="view-button" title="放大画布" onClick={() => state.patchView({ zoom: Math.min(1.4, Number((view.zoom + .1).toFixed(2))) })} disabled={view.viewMode !== 'canvas'}><ZoomIn size={15} /></button>
          <button className={`view-button ${filterOpen ? 'active' : ''}`} title="筛选和画布设置" onClick={() => setFilterOpen((value) => !value)} aria-pressed={filterOpen}><SlidersHorizontal size={15} /></button><button className={`view-button ${view.onlyFavorites ? 'active' : ''}`} title="只看收藏" onClick={() => state.patchView({ onlyFavorites: !view.onlyFavorites })} aria-pressed={view.onlyFavorites}><Star size={15} /></button>
          <button className={`delete-mode-badge ${state.settings.realDeleteEnabled ? 'enabled' : ''}`} title={state.settings.realDeleteEnabled ? '点击关闭真实删除模式' : '点击开启真实删除模式'} onClick={async () => { if (state.settings.realDeleteEnabled) { state.patchSettings({ realDeleteEnabled: false }); notify('已切换到安全删除：只取消客户端关联', 'success'); return } if (await askConfirm('开启后，文件、文件夹和大大文件夹的删除按钮会把真实项目移入 Windows 回收站。每次删除仍会再次确认。', '开启真实删除模式', '确认开启')) { state.patchSettings({ realDeleteEnabled: true }); notify('真实删除模式已开启', 'success') } }}><Trash2 size={13} />{state.settings.realDeleteEnabled ? '真实删除' : '安全删除'}</button><button className="secondary compact" onClick={() => setHistoryOpen(true)}><Redo2 size={16} />历史</button><button className="secondary compact" onClick={() => void runDuplicates()}><Copy size={16} />重复</button><button className={`secondary compact ${workspace.watchEnabled ? 'watching' : ''}`} onClick={async () => { const next = !workspace.watchEnabled; state.patchWorkspace(workspace.id, { watchEnabled: next }); notify(next ? '已开启工作区监控，新文件会进入待分类区' : '已关闭工作区监控', 'info') }}><Eye size={16} />{workspace.watchEnabled ? '监控中' : '监控'}</button>
          <button className="secondary compact" onClick={() => setTaskOpen(true)}><ListChecks size={16} />任务{tasks.some((task) => task.status === 'running') ? ' · 进行中' : ''}</button><button className="secondary compact" onClick={() => setRulesOpen(true)}><Settings size={16} />规则</button><button className="secondary super-add compact" onClick={() => setContainerOpen(true)}><Boxes size={16} />大大文件夹</button><button className="secondary compact" onClick={() => setFolderOpen(true)}><FolderPlus size={16} />文件夹</button><button className="ai-button compact" onClick={runAi} disabled={busy}><Sparkles size={16} />AI 分类</button>
        </div></header>
        <DndContext sensors={sensors} onDragStart={() => setDragActive(true)} onDragCancel={() => setDragActive(false)} onDragEnd={onDragEnd}>
          <div ref={canvasRef} className="canvas" onDragOver={(event) => event.preventDefault()} onDrop={onExternalDrop} onClick={(event) => { if (event.target === event.currentTarget) { setSelected([]); setSelectedEntity(null) } }}>
            <div className="canvas-grid" />
            {selected.length > 0 && <div className="selection-bar"><span>已选择 {selected.length} 个文件</span><button className="secondary compact" onClick={() => setBatchMoveOpen(true)}><FolderPlus size={14} />批量移动</button><button className="secondary compact" onClick={() => setBatchTagOpen(true)}><Star size={14} />批量标签</button><button className="secondary compact" onClick={() => { setSelected([]); notify('已清除选择') }}>清除选择</button><button className="danger-button compact" onClick={() => { const ids = [...selected]; void askConfirm(`确认处理选中的 ${ids.length} 个文件？`, state.settings.realDeleteEnabled ? '删除到回收站' : '移入待分类区', state.settings.realDeleteEnabled ? '移入回收站' : '确认').then(async (ok) => { if (!ok) return; if (!state.settings.realDeleteEnabled) { state.removeFiles(ids); setSelected([]); notify('已移入待分类区'); return } for (const id of ids) await deleteEntity('file', id, true) }) }}><Trash2 size={14} />{state.settings.realDeleteEnabled ? '删除' : '移入待分类'}</button></div>}
            {view.viewMode === 'canvas' ? <div className="canvas-content" style={{ transform: `scale(${view.zoom})` }}>
              {!visibleFiles.length && !visibleFolders.length && !visibleContainers.length && <motion.div className="empty-state" initial={{ opacity: 0 }} animate={{ opacity: 1 }}><div><Boxes size={28} /></div><h2>先创建一个大大模块</h2><p>它是画布上的收纳空间，可以装下多个文件夹模块。<br />真实文件只有在确认后才会移动。</p><button className="primary" onClick={() => setContainerOpen(true)}>创建收纳空间</button></motion.div>}
              {visibleContainers.map((container) => <SuperContainerView key={container.id} container={container} folders={visibleFolders.filter((folder) => folder.containerId === container.id)} watching={Boolean(workspace.watchEnabled && container.valid)} removeLabel={state.settings.realDeleteEnabled ? '删除到回收站' : '取消关联'} onSelect={() => { setSelectedEntity({ type: 'container', id: container.id }); setInspectorOpen(true) }} onRemove={() => void deleteEntity('container', container.id)} onFavorite={() => state.toggleFavorite('container', container.id)} onDetachFolder={(folder) => void detachFolder(folder, container)} onRemoveFolder={(folder) => void deleteEntity('folder', folder.id)} onFavoriteFolder={(folder) => state.toggleFavorite('folder', folder.id)} />)}
              {visibleFolders.filter((folder) => !folder.containerId).map((folder) => <FolderView key={folder.id} folder={folder} removeLabel={state.settings.realDeleteEnabled ? '删除到回收站' : '取消关联'} onSelect={() => { setSelectedEntity({ type: 'folder', id: folder.id }); setInspectorOpen(true) }} onRemove={() => void deleteEntity('folder', folder.id)} onFavorite={() => state.toggleFavorite('folder', folder.id)} />)}
              {visibleFiles.map((file) => <FileCardView key={file.id} file={file} selected={selected.includes(file.id)} deleteLabel={state.settings.realDeleteEnabled ? '删除到回收站' : '移入待分类区'} onDelete={() => void deleteEntity('file', file.id)} onFavorite={() => state.toggleFavorite('file', file.id)} onSelect={(event) => { setSelectedEntity({ type: 'file', id: file.id }); setInspectorOpen(true); setSelected((items) => event.ctrlKey ? items.includes(file.id) ? items.filter((id) => id !== file.id) : [...items, file.id] : [file.id]) }} />)}
            </div> : <ListView files={visibleFiles} folders={visibleFolders} containers={visibleContainers} selected={selectedEntity} onSelect={(type, id) => { setSelectedEntity({ type, id }); setSelected(type === 'file' ? [id] : []); setInspectorOpen(true) }} onPreview={(path) => void openPreview(path)} />}
            <div className="drop-caption">拖入文件或文件夹 · Ctrl 点击可多选 · {Math.round(view.zoom * 100)}%</div>
          </div>
        </DndContext>
      </main>
      {inspectorOpen && <InspectorPanel file={selectedFile} folder={selectedFolder} container={selectedContainer} onClose={() => setInspectorOpen(false)} onPreview={(path) => void openPreview(path)} onOpen={openSystemPath} onTags={saveSelectedTags} onDelete={(type, id) => void deleteEntity(type, id)} onRepair={(type, id) => void repairEntity({ type, id })} onFavorite={(type, id) => state.toggleFavorite(type, id)} deleteLabel={state.settings.realDeleteEnabled ? '删除到回收站' : '取消关联'} />}
      {busy && <div className="busy-pill"><LoaderCircle className="spin" size={16} />正在处理…</div>}
    </div>

    <AnimatePresence>
      {!state.settings.onboardingDone && <Onboarding onDone={() => state.patchSettings({ onboardingDone: true })} />}
      {folderOpen && <FolderDialog onClose={() => setFolderOpen(false)} onAdded={(info) => { state.addFolder(folderAt(info)); setFolderOpen(false); notify('文件夹模块已添加', 'success') }} />}
      {containerOpen && <ContainerDialog onClose={() => setContainerOpen(false)} onAdded={(info) => { state.addContainer(containerAt(info)); setContainerOpen(false); notify('真实大大文件夹已添加', 'success') }} />}
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} notify={notify} onImportBackup={importBackup} onExportBackup={exportBackup} />}
      {taskOpen && <TaskDialog tasks={tasks} onClose={() => setTaskOpen(false)} />}
      {rulesOpen && <RulesDialog workspace={workspace} folders={workspace.folders.filter((folder) => !folder.deleted)} onClose={() => setRulesOpen(false)} onAdd={(rule) => { state.addRule(rule); notify('规则已添加', 'success') }} onRemove={(id) => state.removeRule(id)} onApply={() => { setRulesOpen(false); void applyRules() }} />}
      {batchTagOpen && <BatchTagDialog count={selected.length} onClose={() => setBatchTagOpen(false)} onApply={batchTag} />}
      {batchMoveOpen && <BatchMoveDialog files={workspace.files.filter((file) => selected.includes(file.id))} folders={workspace.folders.filter((folder) => folder.valid && !folder.deleted)} onClose={() => setBatchMoveOpen(false)} onApply={async (folder) => { setBatchMoveOpen(false); await moveToFolder(selected, folder) }} />}
      {aiOpen && <AiDialog suggestions={suggestions} setSuggestions={setSuggestions} files={workspace.files} folders={workspace.folders} containers={workspace.containers ?? []} onClose={() => setAiOpen(false)} onApply={applyAi} />}
      {conflictPrompt && <ConflictDialog prompt={conflictPrompt} onCancel={() => setConflictPrompt(null)} confirm={(message) => askConfirm(message, '确认覆盖', '覆盖并继续')} />}
      {confirmRequest && <ConfirmDialog request={confirmRequest} />}
      {preview && <PreviewDialog preview={preview} onClose={() => setPreview(null)} onOpen={openSystemPath} />}
      {duplicatesOpen && <DuplicateDialog groups={duplicates} onClose={() => setDuplicatesOpen(false)} onOpen={openSystemPath} onInbox={async (path) => { const info = (await window.fileCanvas.inspectPaths([path]))[0]; if (info?.kind === 'file') { addPathInfos([info], { x: 70, y: 100 }); notify('重复文件已移入待分类区') } }} />}
      {historyOpen && <HistoryDialog onClose={() => setHistoryOpen(false)} onUndo={async (id) => { try { const result = await window.fileCanvas.undoOperation(id); if ('conflict' in result) { notify('原位置已有同名项目，暂时无法撤销', 'error'); return } const restored = result.status === 'restored'; if (result.status === 'moved' || restored) { await applyUndoToState(result); setHistoryOpen(false); notify(restored ? '已从回收站恢复' : '已撤销移动', 'success') } else notify(result.error ?? '撤销失败', 'error') } catch (error) { notify(error instanceof Error ? error.message : '撤销失败', 'error') } }} />}
    </AnimatePresence>
    <div className="toast-stack"><AnimatePresence>{toasts.map((toast) => <motion.div key={toast.id} className={`toast ${toast.kind}`} initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, scale: .95 }}>{toast.kind === 'success' ? <Check size={16} /> : toast.kind === 'error' ? <X size={16} /> : <Sparkles size={16} />}{toast.text}</motion.div>)}</AnimatePresence></div>
  </MotionConfig>
}

function ListView({ files, folders, containers, selected, onSelect, onPreview }: { files: FileCard[]; folders: FolderModule[]; containers: SuperContainer[]; selected: Selection | null; onSelect(type: Selection['type'], id: string): void; onPreview(path: string): void }) {
  return <div className="list-view"><div className="list-heading"><span>名称</span><span>类型</span><span>位置 / 状态</span></div><div className="list-scroll">{containers.map((item) => <ListItem key={item.id} icon={<Boxes size={17} />} title={item.name} subtitle={item.path || '需要重新关联'} selected={selected?.type === 'container' && selected.id === item.id} onClick={() => onSelect('container', item.id)} />)}{folders.map((item) => <ListItem key={item.id} icon={<FolderPlus size={17} />} title={item.name} subtitle={`文件夹模块 · ${item.path}`} selected={selected?.type === 'folder' && selected.id === item.id} onClick={() => onSelect('folder', item.id)} />)}{files.map((item) => <ListItem key={item.id} icon={<FileSearch size={17} />} title={item.name} subtitle={`${formatBytes(item.size)} · ${item.valid ? item.path : '原文件已失效'}`} selected={selected?.type === 'file' && selected.id === item.id} onClick={() => { onSelect('file', item.id); void onPreview(item.path) }} />)}{!files.length && !folders.length && !containers.length && <div className="list-empty">没有匹配的项目</div>}</div></div>
}

function InspectorPanel({ file, folder, container, onClose, onPreview, onTags, onOpen, onDelete, onRepair, onFavorite, deleteLabel }: { file?: FileCard; folder?: FolderModule; container?: SuperContainer; onClose(): void; onPreview(path: string): void; onTags(tags: string[]): void; onOpen(path: string): void; onDelete(type: Selection['type'], id: string): void; onRepair(type: Selection['type'], id: string): void; onFavorite(type: Selection['type'], id: string): void; deleteLabel: string }) {
  const item = file ?? folder ?? container
  const [tagText, setTagText] = useState((item?.tags ?? []).join(', '))
  const [treeVersion, setTreeVersion] = useState(0)
  useEffect(() => setTagText((item?.tags ?? []).join(', ')), [item?.id])
  if (!item) return <aside className="inspector empty-inspector"><button className="icon-button" onClick={onClose}><PanelRight size={17} /></button><div><PanelRight size={27} /><strong>选择一个项目</strong><small>查看详情、标签和安全预览</small></div></aside>
  const isFile = Boolean(file)
  const path = item.path
  const saveTags = () => onTags([...new Set(tagText.split(',').map((tag) => tag.trim()).filter(Boolean))].slice(0, 20))
  const type = isFile ? 'file' : folder ? 'folder' : 'container'
  return <aside className="inspector"><div className="inspector-head"><span><small>{isFile ? '文件' : folder ? '文件夹模块' : '大大文件夹'}</small><strong title={item.name}>{item.name}</strong></span><span className="inspector-head-actions"><button className={`icon-button ${item.favorite ? 'favorite-active' : ''}`} onClick={() => onFavorite(type, item.id)} title={item.favorite ? '取消收藏' : '收藏'}><Star size={15} fill={item.favorite ? 'currentColor' : 'none'} /></button><button className="icon-button" onClick={onClose}><X size={17} /></button></span></div><div className="inspector-path" title={path}>{path || '尚未关联真实路径'}</div><div className="inspector-actions">{isFile && <button className="secondary compact" onClick={() => onPreview(path)}><Eye size={15} />预览</button>}<button className="secondary compact" onClick={() => void onOpen(path)} disabled={!path}><FolderPlus size={15} />打开位置</button><button className="secondary compact" onClick={() => onRepair(type, item.id)}><RefreshCw size={15} />重新定位</button><button className="danger-button compact" onClick={() => onDelete(type, item.id)} disabled={!path}><Trash2 size={14} />{deleteLabel}</button></div><div className="inspector-block"><label>标签</label><div className="tag-input"><input value={tagText} onChange={(event) => setTagText(event.target.value)} onBlur={saveTags} placeholder="输入标签，用逗号分隔" /><button onClick={saveTags}>保存</button></div>{(item.tags ?? []).length > 0 && <div className="tag-pills">{item.tags?.map((tag) => <span key={tag}>#{tag}</span>)}</div>}</div>{(folder || container) && path && <div className="inspector-block tree-block"><label className="tree-label">目录浏览<button className="icon-button" title="刷新目录" onClick={() => setTreeVersion((value) => value + 1)}><RefreshCw size={13} /></button></label><DirectoryTree key={treeVersion} rootPath={path} rootName={item.name} onPreview={onPreview} /></div>}<div className="inspector-meta"><div><span>状态</span><strong className={item.valid ? 'good' : 'bad'}>{item.valid ? '路径有效' : '路径失效'}</strong></div>{file && <div><span>大小</span><strong>{formatBytes(file.size)}</strong></div>}{folder && <div><span>直属文件</span><strong>{folder.fileCount}</strong></div>}{container && <div><span>已收纳文件夹</span><strong>{container.folderCount}</strong></div>}</div></aside>
}

function PreviewDialog({ preview, onClose, onOpen }: { preview: PreviewResult; onClose(): void; onOpen(path: string): void }) {
  const [media, setMedia] = useState<MediaMetadata | null>(null)
  useEffect(() => { if (preview.kind === 'media') void window.fileCanvas.getMediaMetadata(preview.path).then(setMedia).catch(() => setMedia(null)); else setMedia(null) }, [preview.path, preview.kind])
  const mediaLabel = media ? `${media.durationMs ? `${Math.round(media.durationMs / 1000)} 秒` : '时长未知'}${media.codec ? ` · ${media.codec}` : ''}` : ''
  return <Modal title={`预览 · ${preview.name}`} onClose={onClose} wide><div className="preview-shell"><PreviewContent preview={preview} /></div><div className="preview-footer"><span>{formatBytes(preview.size)} · {preview.kind === 'metadata' ? '元数据' : '安全只读预览'}{mediaLabel ? ` · ${mediaLabel}` : ''}</span><button className="secondary compact" onClick={() => void onOpen(preview.path)}>使用系统程序打开</button></div></Modal>
}

function DuplicateDialog({ groups, onClose, onOpen, onInbox }: { groups: DuplicateGroup[]; onClose(): void; onOpen(path: string): void; onInbox(path: string): void }) {
  return <Modal title="重复文件检测" onClose={onClose} wide><p className="modal-lead">仅报告内容完全相同的文件，不会自动删除任何文件。你可以打开位置或把单个副本放回待分类区。</p>{!groups.length ? <div className="report-empty"><Copy size={26} /><strong>没有发现重复文件</strong><small>按需扫描关联目录后，结果会显示在这里。</small></div> : <div className="duplicate-groups">{groups.map((group) => <div className="duplicate-group" key={group.key}><header><span>{formatBytes(group.size)}</span><small>{group.items.length} 个副本 · SHA-256 {group.key.slice(0, 10)}…</small></header>{group.items.map((item) => <div className="duplicate-item" key={item.path}><button onClick={() => onOpen(item.path)}><FileSearch size={14} /><span title={item.path}>{item.path}</span><ChevronRight size={14} /></button><button className="duplicate-inbox" onClick={() => onInbox(item.path)}>移入待处理区</button></div>)}</div>)}</div>}<div className="modal-actions"><button className="primary" onClick={onClose}>完成</button></div></Modal>
}

function HistoryDialog({ onClose, onUndo }: { onClose(): void; onUndo(id: string): void }) {
  const [history, setHistory] = useState<import('../../shared/types').OperationRecord[]>([])
  useEffect(() => { void window.fileCanvas.listHistory().then(setHistory) }, [])
  return <Modal title="操作历史" onClose={onClose} wide><p className="modal-lead">历史记录保存在本机。撤销前会重新检查路径和文件状态，避免误恢复。</p>{!history.length ? <div className="report-empty"><Redo2 size={26} /><strong>还没有操作记录</strong></div> : <div className="history-list">{[...history].reverse().map((item) => { const deleted = item.action === 'delete'; return <div className={`history-row ${item.status}`} key={item.id}><span className="history-kind">{deleted ? <Trash2 size={15} /> : item.kind === 'directory' ? <Boxes size={15} /> : <FileSearch size={15} />}</span><div><strong>{item.from.split(/[\\/]/).at(-1)}</strong><small>{deleted ? `删除到回收站 · ${item.from}` : `${item.from} → ${item.to ?? ''}`}</small></div><span className="history-status">{item.status === 'undone' ? '已撤销' : deleted ? '已删除' : '已完成'}</span>{item.status === 'completed' && <button className="secondary compact" onClick={() => onUndo(item.id)}>撤销</button>}</div> })}</div>}<div className="modal-actions"><button className="primary" onClick={onClose}>完成</button></div></Modal>
}

function Onboarding({ onDone }: { onDone(): void }) {
  return <Modal title="欢迎来到文件画布" onClose={onDone}><div className="onboarding-art"><Sparkles size={38} /></div><h3>像整理桌面一样整理文件</h3><p className="modal-lead">先创建能收纳文件夹的“大大模块”，再把真实文件夹放进去。文件拖入后只会建立卡片，确认归类后才真正移动。</p><div className="onboarding-points"><span><b>1</b>创建收纳空间</span><span><b>2</b>放入文件夹</span><span><b>3</b>分类文件</span></div><button className="primary full" onClick={onDone}>开始使用</button></Modal>
}

function ContainerDialog({ onClose, onAdded }: { onClose(): void; onAdded(info: PathInfo): void }) {
  const [mode, setMode] = useState<'create' | 'link'>('create')
  const [parent, setParent] = useState('')
  const [name, setName] = useState('我的文件收纳箱')
  const [error, setError] = useState('')
  useEffect(() => { void window.fileCanvas.getDesktopPath().then(setParent) }, [])
  const choose = async () => {
    const selected = await window.fileCanvas.selectDirectory()
    if (!selected) return
    if (mode === 'link') {
      const info = (await window.fileCanvas.inspectPaths([selected]))[0]
      if (info.kind === 'directory') onAdded(info)
    } else setParent(selected)
  }
  const create = async () => { setError(''); try { onAdded(await window.fileCanvas.createDirectory(parent, name)) } catch (error) { setError(error instanceof Error ? error.message : '创建失败') } }
  return <Modal title="添加真实大大文件夹" onClose={onClose}>
    <div className="segmented"><button className={mode === 'create' ? 'active' : ''} onClick={() => setMode('create')}><FolderPlus size={16} />新建真实文件夹</button><button className={mode === 'link' ? 'active' : ''} onClick={() => setMode('link')}><Link2 size={16} />关联本地文件夹</button></div>
    {mode === 'link' ? <><div className="container-preview"><Boxes size={31} /><span><small>真实大大模块</small><strong>选择已有本地文件夹</strong></span></div><p className="modal-lead">所选文件夹会成为大大模块。以后把文件夹模块拖进去时，真实文件夹也会移动到它下面。</p><button className="primary full" onClick={choose}>选择本地文件夹</button></> : <><div className="container-preview"><Boxes size={31} /><span><small>真实大大模块</small><strong>{name || '未命名文件夹'}</strong></span></div><p className="modal-lead">应用将在所选位置创建一个真实文件夹。默认位置是桌面。</p><div className="form-stack"><label>创建位置<div className="path-picker"><input value={parent} readOnly /><button onClick={choose}>选择</button></div></label><label>文件夹名称<input className="editable-input" autoFocus spellCheck={false} value={name} onInput={(event) => setName(event.currentTarget.value)} placeholder="例如：工作资料" /></label>{error && <div className="dialog-error">{error}</div>}<button className="primary full" disabled={!parent || !name.trim()} onClick={create}>创建真实大大文件夹</button></div></>}
  </Modal>
}

function FolderDialog({ onClose, onAdded }: { onClose(): void; onAdded(info: PathInfo): void }) {
  const [mode, setMode] = useState<'link' | 'create'>('link')
  const [parent, setParent] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const choose = async () => { const selected = await window.fileCanvas.selectDirectory(); if (!selected) return; if (mode === 'link') { const info = (await window.fileCanvas.inspectPaths([selected]))[0]; if (info.kind === 'directory') onAdded(info) } else setParent(selected) }
  useEffect(() => { if (mode === 'create' && !parent) void window.fileCanvas.getDesktopPath().then(setParent) }, [mode])
  const create = async () => { setError(''); try { onAdded(await window.fileCanvas.createDirectory(parent, name)) } catch (error) { setError(error instanceof Error ? error.message : '创建失败') } }
  return <Modal title="添加文件夹模块" onClose={onClose}><div className="segmented"><button className={mode === 'link' ? 'active' : ''} onClick={() => setMode('link')}><Link2 size={16} />关联已有</button><button className={mode === 'create' ? 'active' : ''} onClick={() => setMode('create')}><FolderPlus size={16} />新建文件夹</button></div>
    {mode === 'link' ? <><p className="modal-lead">选择电脑中的现有文件夹。应用只会建立关联，不会移动或扫描子目录。</p><button className="primary full" onClick={choose}>选择文件夹</button></> : <div className="form-stack"><label>保存位置<div className="path-picker"><input value={parent} readOnly /><button onClick={choose}>选择</button></div></label><label>文件夹名称<input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：项目资料" /></label>{error && <div className="dialog-error">{error}</div>}<button className="primary full" disabled={!parent || !name.trim()} onClick={create}>创建并添加</button></div>}
  </Modal>
}

function SettingsDialog({ onClose, notify, onImportBackup, onExportBackup }: { onClose(): void; notify(text: string, kind?: Toast['kind']): void; onImportBackup?(): void; onExportBackup?(): void }) {
  const state = useAppStore()
  const [baseUrl, setBaseUrl] = useState(state.settings.baseUrl)
  const [model, setModel] = useState(state.settings.model)
  const [aiInstructions, setAiInstructions] = useState(state.settings.aiInstructions)
  const [protectedPaths, setProtectedPaths] = useState(state.settings.protectedPaths ?? [])
  const [key, setKey] = useState('')
  const [testing, setTesting] = useState(false)
  const save = async () => { try { if (key.trim()) await window.fileCanvas.saveApiKey(key); state.patchSettings({ baseUrl, model, aiInstructions, protectedPaths, hasApiKey: key.trim() ? true : state.settings.hasApiKey }); setKey(''); notify('设置已安全保存', 'success') } catch (error) { notify(error instanceof Error ? error.message : '保存失败', 'error') } }
  const test = async () => { setTesting(true); await save(); const result = await window.fileCanvas.testAi({ baseUrl, model }); notify(result.message, result.ok ? 'success' : 'error'); setTesting(false) }
  const addProtected = async () => { const selected = await window.fileCanvas.selectDirectory(); if (selected && !protectedPaths.some((item) => item.toLowerCase() === selected.toLowerCase())) setProtectedPaths((items) => [...items, selected]) }
  return <Modal title="设置" onClose={onClose} wide><div className="settings-section"><div><h3>百炼 AI</h3><p>密钥经系统加密后保存在本机，界面无法读取已保存的明文。</p></div><span className={`status-dot ${state.settings.hasApiKey ? 'ready' : ''}`}>{state.settings.hasApiKey ? '已配置' : '未配置'}</span></div><div className="form-stack"><label>Base URL<input value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} /></label><label>模型 ID<input value={model} onChange={(event) => setModel(event.target.value)} /></label><label>API 密钥<input type="password" autoComplete="off" value={key} onChange={(event) => setKey(event.target.value)} placeholder={state.settings.hasApiKey ? '已安全保存；留空表示不更改' : '请粘贴重新生成的密钥'} /></label><label>AI 自定义分类指令<textarea value={aiInstructions} onChange={(event) => setAiInstructions(event.target.value)} placeholder="例如：工作文档优先放入项目文件夹，图片按年份整理" rows={3} /></label><label>主题<select value={state.settings.theme ?? 'dark'} onChange={(event) => state.patchSettings({ theme: event.target.value as 'dark' | 'light' | 'system' })}><option value="dark">深色玻璃</option><option value="light">明亮模式</option><option value="system">跟随系统</option></select></label><label className="toggle-row danger-toggle"><span><b>真实删除模式</b><small>删除按钮会把真实项目移入 Windows 回收站</small></span><input type="checkbox" checked={state.settings.realDeleteEnabled} onChange={(event) => state.patchSettings({ realDeleteEnabled: event.target.checked })} /></label><label className="toggle-row"><span><b>整理提醒</b><small>待分类文件达到阈值时提示</small></span><input type="checkbox" checked={state.settings.reminderEnabled} onChange={(event) => state.patchSettings({ reminderEnabled: event.target.checked })} /></label><label>提醒阈值<input type="number" min={1} max={9999} value={state.settings.reminderThreshold} onChange={(event) => state.patchSettings({ reminderThreshold: Math.max(1, Number(event.target.value) || 1) })} /></label><label className="toggle-row"><span><b>减少动态效果</b><small>关闭弹簧和缩放动画</small></span><input type="checkbox" checked={state.settings.reduceMotion} onChange={(event) => state.patchSettings({ reduceMotion: event.target.checked })} /></label><div className="protected-section"><div className="settings-section"><span><b>受保护目录</b><small>禁止移动或删除其中的项目</small></span><button className="secondary compact" onClick={addProtected}><ShieldCheck size={14} />添加</button></div>{protectedPaths.map((item) => <div className="protected-path" key={item}><span title={item}>{item}</span><button className="icon-button" onClick={() => setProtectedPaths((items) => items.filter((path) => path !== item))}><X size={14} /></button></div>)}</div><div className="backup-actions"><button className="secondary compact" onClick={() => onExportBackup ? onExportBackup() : undefined}><Download size={14} />导出备份</button><button className="secondary compact" onClick={() => onImportBackup ? onImportBackup() : undefined}><Upload size={14} />导入备份</button></div></div><div className="modal-actions"><button className="secondary" disabled={testing} onClick={test}>{testing ? '测试中…' : '保存并测试连接'}</button><button className="primary" onClick={async () => { await save(); onClose() }}>保存</button></div></Modal>
}

function AiDialog({ suggestions, setSuggestions, files, folders, containers, onClose, onApply }: { suggestions: AiClassificationResult; setSuggestions(value: AiClassificationResult): void; files: FileCard[]; folders: FolderModule[]; containers: SuperContainer[]; onClose(): void; onApply(): void }) {
  const updateFile = (index: number, patch: Partial<AiSuggestion>) => setSuggestions({ ...suggestions, fileSuggestions: suggestions.fileSuggestions.map((item, current) => current === index ? { ...item, ...patch } : item) })
  const updateFolder = (index: number, patch: Partial<import('../../shared/types').AiFolderSuggestion>) => setSuggestions({ ...suggestions, folderSuggestions: suggestions.folderSuggestions.map((item, current) => current === index ? { ...item, ...patch } : item) })
  return <Modal title="AI 分类预览" onClose={onClose} wide><p className="modal-lead">AI 同时整理文件和文件夹。这里的建议可以编辑；点击确认后才会创建真实目录或移动真实文件。</p>
    <div className="ai-section-title"><Sparkles size={14} />文件 → 文件夹模块 <span>{suggestions.fileSuggestions.length}</span></div>
    <div className="ai-list">{suggestions.fileSuggestions.map((item, index) => { const file = files.find((entry) => entry.id === item.fileId); return <div className={`ai-row ${item.selected ? '' : 'disabled'}`} key={`${item.fileId}-${index}`}><input type="checkbox" checked={item.selected} onChange={(event) => updateFile(index, { selected: event.target.checked })} /><div className="ai-file"><strong>{file?.name ?? '未知文件'}</strong><small>{item.reason} · {Math.round(item.confidence * 100)}%{item.suggestedTags?.length ? ` · 标签：${item.suggestedTags.join('、')}` : ''}</small></div><select value={item.targetFolderId ?? '__new'} onChange={(event) => updateFile(index, event.target.value === '__new' ? { targetFolderId: null, newFolderName: item.newFolderName || 'AI 分类' } : { targetFolderId: event.target.value, newFolderName: null })}>{folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}<option value="__new">＋ 新建文件夹</option></select>{!item.targetFolderId && <input className="new-folder-input" value={item.newFolderName ?? ''} onChange={(event) => updateFile(index, { newFolderName: event.target.value })} />}</div> })}</div>
    <div className="ai-section-title"><Boxes size={14} />文件夹模块 → 大大文件夹 <span>{suggestions.folderSuggestions.length}</span></div>
    <div className="ai-list">{suggestions.folderSuggestions.map((item, index) => { const folder = folders.find((entry) => entry.id === item.folderId); return <div className={`ai-row ${item.selected ? '' : 'disabled'}`} key={`${item.folderId}-${index}`}><input type="checkbox" checked={item.selected} onChange={(event) => updateFolder(index, { selected: event.target.checked })} /><div className="ai-file"><strong>{folder?.name ?? '未知文件夹'}</strong><small>{item.reason} · {Math.round(item.confidence * 100)}%{item.suggestedTags?.length ? ` · 标签：${item.suggestedTags.join('、')}` : ''}</small></div><select value={item.targetContainerId ?? '__new'} onChange={(event) => updateFolder(index, event.target.value === '__new' ? { targetContainerId: null, newContainerName: item.newContainerName || 'AI 收纳箱' } : { targetContainerId: event.target.value, newContainerName: null })}>{containers.map((container) => <option key={container.id} value={container.id}>{container.name}</option>)}<option value="__new">＋ 新建大大文件夹</option></select>{!item.targetContainerId && <input className="new-folder-input" value={item.newContainerName ?? ''} onChange={(event) => updateFolder(index, { newContainerName: event.target.value })} placeholder="新建名称或层级末段" />}{!item.targetContainerId && item.newContainerPath?.length ? <small className="ai-path-hint">层级：{item.newContainerPath.join(' / ')}</small> : null}</div> })}</div>
    <div className="modal-actions"><button className="secondary" onClick={onClose}>取消</button><button className="primary" onClick={onApply}>确认并执行分类</button></div></Modal>
}

function TaskDialog({ tasks, onClose }: { tasks: TaskRecord[]; onClose(): void }) {
  return <Modal title="任务中心" onClose={onClose} wide><p className="modal-lead">实时查看移动、删除、规则整理、备份和路径修复任务。失败项不会覆盖原文件。</p>{!tasks.length ? <div className="report-empty"><ListChecks size={26} /><strong>暂无任务</strong><small>执行移动、删除或规则整理后会显示在这里。</small></div> : <div className="task-list">{tasks.map((task) => <div className={`task-row ${task.status}`} key={task.id}><span className="task-icon">{task.kind === 'delete' ? <Trash2 size={15} /> : task.kind === 'backup' ? <Download size={15} /> : task.kind === 'repair' ? <RefreshCw size={15} /> : <ListChecks size={15} />}</span><div className="task-main"><strong>{task.label}</strong><small>{new Date(task.createdAt).toLocaleTimeString()} · {task.status === 'running' ? '进行中' : task.status === 'queued' ? '排队中' : task.status === 'completed' ? '已完成' : `失败：${task.error ?? ''}`}</small><div className="task-progress"><span style={{ width: `${task.progress}%` }} /></div></div><b>{task.progress}%</b></div>)}</div>}<div className="modal-actions"><button className="primary" onClick={onClose}>完成</button></div></Modal>
}

function BatchTagDialog({ count, onClose, onApply }: { count: number; onClose(): void; onApply(tags: string[]): void }) {
  const [value, setValue] = useState('')
  return <Modal title="批量添加标签" onClose={onClose}><p className="modal-lead">为选中的 {count} 个文件添加标签，原有标签会保留。</p><label>标签（逗号分隔）<input autoFocus value={value} onChange={(event) => setValue(event.target.value)} placeholder="例如：待处理, 项目A" /></label><div className="modal-actions"><button className="secondary" onClick={onClose}>取消</button><button className="primary" disabled={!value.trim()} onClick={() => onApply([...new Set(value.split(',').map((tag) => tag.trim()).filter(Boolean))].slice(0, 20))}>保存标签</button></div></Modal>
}

function BatchMoveDialog({ files, folders, onClose, onApply }: { files: FileCard[]; folders: FolderModule[]; onClose(): void; onApply(folder: FolderModule): void }) {
  const [folderId, setFolderId] = useState(folders[0]?.id ?? '')
  const target = folders.find((folder) => folder.id === folderId)
  return <Modal title="批量移动文件" onClose={onClose}><p className="modal-lead">将选中的 {files.length} 个文件剪切移动到同一个普通文件夹。</p><label>目标文件夹<select value={folderId} onChange={(event) => setFolderId(event.target.value)}>{folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}</select></label>{target && <div className="inspector-path">{target.path}</div>}<div className="modal-actions"><button className="secondary" onClick={onClose}>取消</button><button className="primary" disabled={!target} onClick={() => target && onApply(target)}>确认移动</button></div></Modal>
}

function RulesDialog({ workspace, folders, onClose, onAdd, onRemove, onApply }: { workspace: import('../../shared/types').Workspace; folders: FolderModule[]; onClose(): void; onAdd(rule: ClassificationRule): void; onRemove(id: string): void; onApply(): void }) {
  const [name, setName] = useState('按扩展名整理')
  const [extension, setExtension] = useState('.pdf')
  const [targetFolderId, setTargetFolderId] = useState('')
  const [newFolderName, setNewFolderName] = useState('文档')
  const create = () => { if (!extension.trim() && !newFolderName.trim() && !targetFolderId) return; onAdd({ id: crypto.randomUUID(), name: name.trim() || '未命名规则', extension: extension.trim(), targetFolderId: targetFolderId || null, newFolderName: targetFolderId ? null : newFolderName.trim(), enabled: true }); setName('按扩展名整理') }
  return <Modal title="本地分类规则" onClose={onClose} wide><p className="modal-lead">规则在本机匹配文件名和扩展名，不上传内容。点击“应用规则”后才会真实移动文件。</p><div className="rule-editor"><input value={name} onChange={(event) => setName(event.target.value)} placeholder="规则名称" /><input value={extension} onChange={(event) => setExtension(event.target.value)} placeholder="扩展名，如 .pdf" /><select value={targetFolderId} onChange={(event) => setTargetFolderId(event.target.value)}><option value="">新建目标文件夹</option>{folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}</select>{!targetFolderId && <input value={newFolderName} onChange={(event) => setNewFolderName(event.target.value)} placeholder="新文件夹名称" />}<button className="secondary compact" onClick={create}><Plus size={14} />添加规则</button></div><div className="rules-list">{(workspace.rules ?? []).map((rule) => <div className="rule-row" key={rule.id}><span><strong>{rule.name}</strong><small>{rule.extension || '所有扩展名'} → {rule.targetFolderId ? folders.find((folder) => folder.id === rule.targetFolderId)?.name ?? '目标文件夹' : rule.newFolderName}</small></span><button className="icon-button" onClick={() => onRemove(rule.id)}><Trash2 size={14} /></button></div>)}{!(workspace.rules ?? []).length && <small className="muted">还没有规则</small>}</div><div className="modal-actions"><button className="secondary" onClick={onClose}>关闭</button><button className="primary" disabled={!(workspace.rules ?? []).length} onClick={onApply}>应用规则</button></div></Modal>
}
