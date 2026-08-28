import type { AiClassificationResult, AiFolderSuggestion, AiSuggestion, PersistedState } from './types'

export function isPersistedState(value: unknown): value is PersistedState {
  if (!value || typeof value !== 'object') return false
  const state = value as { version?: number; activeWorkspaceId?: unknown; workspaces?: unknown; settings?: unknown }
  return (state.version === 1 || state.version === 2) && typeof state.activeWorkspaceId === 'string' && Array.isArray(state.workspaces) && Boolean(state.settings)
}

export function validateClassification(raw: unknown, fileIds: Set<string>, folderIds: Set<string>, containerIds: Set<string>): AiClassificationResult {
  if (!raw || typeof raw !== 'object') throw new Error('AI 返回格式不正确')
  const value = raw as Record<string, unknown>
  // File suggestions may only point at real folder modules.  Container IDs are
  // deliberately kept out of this set so an AI response can never route a
  // file directly into a large container by mistake.
  const fileSuggestions = Array.isArray(value.fileSuggestions) ? validateSuggestions({ suggestions: value.fileSuggestions }, fileIds, folderIds) : []
  const folderSuggestions: AiFolderSuggestion[] = Array.isArray(value.folderSuggestions) ? value.folderSuggestions.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const entry = item as Record<string, unknown>
    if (typeof entry.folderId !== 'string' || !folderIds.has(entry.folderId)) return []
    const targetContainerId = typeof entry.targetContainerId === 'string' && containerIds.has(entry.targetContainerId) ? entry.targetContainerId : null
    const newContainerName = typeof entry.newContainerName === 'string' ? entry.newContainerName.trim().slice(0, 120) : null
    const newContainerPath = Array.isArray(entry.newContainerPath) ? entry.newContainerPath.filter((segment): segment is string => typeof segment === 'string').map((segment) => segment.trim().replace(/[\\/:*?"<>|]/g, '')).filter(Boolean).slice(0, 5) : undefined
    if (!targetContainerId && !newContainerName && !newContainerPath?.length) return []
    const confidence = Math.max(0, Math.min(1, Number(entry.confidence) || 0))
    const suggestedTags = Array.isArray(entry.suggestedTags) ? entry.suggestedTags.filter((tag): tag is string => typeof tag === 'string').map((tag) => tag.trim()).filter(Boolean).slice(0, 10) : undefined
    return [{ folderId: entry.folderId, targetContainerId, newContainerName: newContainerName ?? newContainerPath?.at(-1) ?? null, ...(newContainerPath?.length ? { newContainerPath } : {}), reason: typeof entry.reason === 'string' ? entry.reason.slice(0, 240) : '根据文件夹内容判断', confidence, selected: confidence >= 0.45, ...(suggestedTags?.length ? { suggestedTags } : {}) }]
  }) : []
  return { fileSuggestions, folderSuggestions }
}

export function validateSuggestions(raw: unknown, fileIds: Set<string>, folderIds: Set<string>): AiSuggestion[] {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as { suggestions?: unknown }).suggestions)) throw new Error('AI 返回格式不正确')
  return (raw as { suggestions: unknown[] }).suggestions.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const value = item as Record<string, unknown>
    if (typeof value.fileId !== 'string' || !fileIds.has(value.fileId)) return []
    const targetFolderId = typeof value.targetFolderId === 'string' && folderIds.has(value.targetFolderId) ? value.targetFolderId : null
    const newFolderName = typeof value.newFolderName === 'string' ? value.newFolderName.trim().slice(0, 120) : null
    if (!targetFolderId && !newFolderName) return []
    const suggestedTags = Array.isArray(value.suggestedTags) ? value.suggestedTags.filter((tag): tag is string => typeof tag === 'string').map((tag) => tag.trim()).filter(Boolean).slice(0, 10) : undefined
    return [{
      fileId: value.fileId,
      targetFolderId,
      newFolderName,
      reason: typeof value.reason === 'string' ? value.reason.slice(0, 240) : '根据文件信息判断',
      confidence: Math.max(0, Math.min(1, Number(value.confidence) || 0)),
      selected: (Number(value.confidence) || 0) >= 0.45,
      ...(suggestedTags?.length ? { suggestedTags } : {})
    }]
  })
}
