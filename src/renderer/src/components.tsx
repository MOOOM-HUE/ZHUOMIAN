import { useDraggable, useDroppable } from '@dnd-kit/core'
import { CSS } from '@dnd-kit/utilities'
import { Box, ChevronDown, ChevronRight, Eye, File, FileArchive, FileCode2, FileImage, FileText, Folder, FolderOpen, LoaderCircle, PackageOpen, Star, Trash2, Ungroup } from 'lucide-react'
import { useState } from 'react'
import type { DirectoryChild, FileCard as FileCardType, FolderModule as FolderType, PreviewResult, SuperContainer as SuperContainerType } from '../../shared/types'

function iconFor(extension: string) {
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'].includes(extension)) return FileImage
  if (['.zip', '.rar', '.7z', '.tar', '.gz'].includes(extension)) return FileArchive
  if (['.js', '.ts', '.tsx', '.jsx', '.py', '.java', '.c', '.cpp', '.html', '.css'].includes(extension)) return FileCode2
  if (['.txt', '.md', '.pdf', '.doc', '.docx'].includes(extension)) return FileText
  return File
}

export const formatBytes = (bytes: number): string => {
  if (!bytes) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), 3)
  return `${(bytes / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`
}

export function FileCardView({ file, selected, onSelect, onDelete, onFavorite, deleteLabel = '移入待分类区' }: { file: FileCardType; selected: boolean; onSelect(event: React.MouseEvent): void; onDelete(): void; onFavorite?(): void; deleteLabel?: string }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: `file:${file.id}`, data: { type: 'file', fileId: file.id } })
  const Icon = iconFor(file.extension)
  return <article
    ref={setNodeRef}
    className={`file-card ${selected ? 'selected' : ''} ${!file.valid ? 'invalid' : ''} ${isDragging ? 'dragging' : ''}`}
    style={{ left: file.position.x, top: file.position.y, transform: CSS.Transform.toString(transform), zIndex: isDragging ? 40 : 4 }}
    onClick={onSelect} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onSelect(event as unknown as React.MouseEvent) }}
    {...listeners} {...attributes} role="button" tabIndex={0}
  >
    <span className="file-icon"><Icon size={21} /></span>
    <span className="file-copy"><strong title={file.name}>{file.name}</strong><small>{file.valid ? `${file.extension || '文件'} · ${formatBytes(file.size)}` : '原文件已失效'}</small></span>
    <span className="file-card-actions"><button className={`file-favorite ${file.favorite ? 'active' : ''}`} title={file.favorite ? '取消收藏' : '收藏'} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); onFavorite?.() }}><Star size={13} fill={file.favorite ? 'currentColor' : 'none'} /></button><button className="file-delete" title={deleteLabel} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); onDelete() }}><Trash2 size={14} /></button></span>
  </article>
}

export function FolderView({ folder, onRemove, onDetach, onSelect, onFavorite, removeLabel = '取消关联', compact = false, positionOverride }: { folder: FolderType; onRemove(): void; onDetach?: () => void; onSelect?: () => void; onFavorite?: () => void; removeLabel?: string; compact?: boolean; positionOverride?: { x: number; y: number } }) {
  const drag = useDraggable({ id: `folder:${folder.id}`, data: { type: 'folder', folderId: folder.id } })
  const drop = useDroppable({ id: `folder-drop:${folder.id}`, data: { type: 'folder-drop', folderId: folder.id } })
  const setRef = (element: HTMLElement | null) => { drag.setNodeRef(element); drop.setNodeRef(element) }
  return <section
    ref={setRef}
    className={`folder-module ${compact ? 'compact-folder' : ''} ${drop.isOver ? 'drop-over' : ''} ${!folder.valid ? 'invalid' : ''} ${drag.isDragging ? 'dragging' : ''}`}
    style={{ left: positionOverride?.x ?? folder.position?.x ?? 80, top: positionOverride?.y ?? folder.position?.y ?? 100, width: compact ? 185 : folder.size?.width ?? 270, height: compact ? 142 : folder.size?.height ?? 158, minHeight: compact ? 142 : folder.size?.height ?? 158, transform: CSS.Transform.toString(drag.transform), zIndex: drag.isDragging ? 30 : 2 }}
    onClick={(event) => { if (!(event.target as HTMLElement).closest('button')) onSelect?.() }}
  >
    <header {...drag.listeners} {...drag.attributes}>
      <span className="folder-icon"><FolderOpen size={24} /></span>
      <span><strong>{folder.name}</strong><small>{folder.valid ? `${folder.fileCount} 个文件` : '目录不可用'}</small></span>
      <span className="folder-actions">{onFavorite && <button className={`icon-button ${folder.favorite ? 'favorite-active' : ''}`} title={folder.favorite ? '取消收藏' : '收藏'} onPointerDown={(event) => event.stopPropagation()} onClick={onFavorite}><Star size={14} fill={folder.favorite ? 'currentColor' : 'none'} /></button>}{onDetach && <button className="icon-button" title="移出收纳空间" onPointerDown={(event) => event.stopPropagation()} onClick={onDetach}><Ungroup size={15} /></button>}<button className="icon-button" title={removeLabel} onPointerDown={(event) => event.stopPropagation()} onClick={onRemove}><Trash2 size={16} /></button></span>
    </header>
    <div className="folder-path" title={folder.path}>{folder.path}</div>
    <div className="folder-drop-hint"><Folder size={16} />拖到这里归档</div>
  </section>
}

export function SuperContainerView({ container, folders, onRemove, onDetachFolder, onRemoveFolder, onSelect, onFavorite, onFavoriteFolder, watching = false, removeLabel = '取消关联' }: { container: SuperContainerType; folders: FolderType[]; onRemove(): void; onDetachFolder(folder: FolderType): void; onRemoveFolder(folder: FolderType): void; onSelect?: () => void; onFavorite?: () => void; onFavoriteFolder?(folder: FolderType): void; watching?: boolean; removeLabel?: string }) {
  const drag = useDraggable({ id: `container:${container.id}`, data: { type: 'container', containerId: container.id } })
  const drop = useDroppable({ id: `container-drop:${container.id}`, data: { type: 'container-drop', containerId: container.id } })
  const setRef = (element: HTMLElement | null) => { drag.setNodeRef(element); drop.setNodeRef(element) }
  return <section
    ref={setRef}
    className={`super-container ${folders.length >= 8 ? 'at-capacity' : ''} ${drop.isOver ? 'drop-over' : ''} ${drag.isDragging ? 'dragging' : ''}`}
    style={{ left: container.position.x, top: container.position.y, width: Math.max(container.size.width, 820), height: Math.max(container.size.height, 400, 90 + Math.ceil(folders.length / 4) * 156), transform: CSS.Transform.toString(drag.transform), zIndex: drag.isDragging ? 20 : 1 }}
    onClick={(event) => { if (!(event.target as HTMLElement).closest('button,section')) onSelect?.() }}
  >
    <header className="super-header" {...drag.listeners} {...drag.attributes}>
      <span className="super-icon"><PackageOpen size={22} /></span>
      <span><small>{container.valid ? '真实大大文件夹' : '需要重新关联真实文件夹'}</small><strong>{container.name}</strong><em className="super-path" title={container.path}>{container.path || '旧版虚拟模块，请删除后重新创建'}</em></span>
      <span className={`super-count ${folders.length >= 8 ? 'full' : ''}`} title={container.valid ? `磁盘中有 ${container.folderCount} 个直属子文件夹` : '未关联真实路径'}><Box size={13} />{container.valid ? `${folders.length}/8 格` : '未关联'}{watching && <em className="watch-badge"><Eye size={11} />监控</em>}</span>
      <span className="folder-actions">{onFavorite && <button className={`icon-button ${container.favorite ? 'favorite-active' : ''}`} title={container.favorite ? '取消收藏' : '收藏'} onPointerDown={(event) => event.stopPropagation()} onClick={onFavorite}><Star size={14} fill={container.favorite ? 'currentColor' : 'none'} /></button>}<button className="icon-button" title={removeLabel} onPointerDown={(event) => event.stopPropagation()} onClick={onRemove}><Trash2 size={16} /></button></span>
    </header>
    <div className="super-body">
      <div className="capacity-slots" aria-hidden="true">{Array.from({ length: 8 }, (_, index) => <span className={index < folders.length ? 'filled' : ''} key={index}>{index + 1}</span>)}</div>
      {!folders.length && <div className="super-empty"><FolderOpen size={22} /><strong>把文件夹模块拖到 8 格收纳区</strong><small>支持 4 列 × 2 行，最多收纳 8 个文件夹</small></div>}
      {folders.map((folder, index) => <FolderView key={folder.id} folder={folder} compact positionOverride={{ x: 18 + (index % 4) * 197, y: 16 + Math.floor(index / 4) * 156 }} onDetach={() => onDetachFolder(folder)} onRemove={() => onRemoveFolder(folder)} onFavorite={onFavoriteFolder ? () => onFavoriteFolder(folder) : undefined} removeLabel={removeLabel} />)}
    </div>
  </section>
}

export function DirectoryTree({ rootPath, rootName, onPreview }: { rootPath: string; rootName: string; onPreview(path: string): void }) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [children, setChildren] = useState<Record<string, DirectoryChild[]>>({})
  const [loading, setLoading] = useState<Set<string>>(new Set())
  const toggle = async (path: string) => {
    if (expanded.has(path)) { setExpanded((value) => new Set([...value].filter((item) => item !== path))); return }
    if (!children[path]) {
      setLoading((value) => new Set(value).add(path))
      try { const items = await window.fileCanvas.listDirectoryChildren(path); setChildren((value) => ({ ...value, [path]: items })) } catch { setChildren((value) => ({ ...value, [path]: [] })) } finally { setLoading((value) => new Set([...value].filter((item) => item !== path))) }
    }
    setExpanded((value) => new Set(value).add(path))
  }
  const renderNode = (item: DirectoryChild, depth: number): React.ReactNode => { const open = expanded.has(item.path); const nested = children[item.path] ?? []; return <div key={item.path}><button className="tree-row" style={{ paddingLeft: 12 + depth * 15 }} onClick={() => item.kind === 'directory' ? toggle(item.path) : onPreview(item.path)}>{item.kind === 'directory' ? open ? <ChevronDown size={13} /> : <ChevronRight size={13} /> : <span className="tree-spacer" />}<span className={`tree-dot ${item.kind}`}>{item.kind === 'directory' ? <Folder size={13} /> : <FileText size={12} />}</span><span title={item.path}>{item.name}</span>{item.kind === 'directory' && loading.has(item.path) && <LoaderCircle className="spin" size={12} />}</button>{open && nested.map((child) => renderNode(child, depth + 1))}</div> }
  return <div className="directory-tree"><button className="tree-row tree-root" onClick={() => toggle(rootPath)}>{expanded.has(rootPath) ? <ChevronDown size={13} /> : <ChevronRight size={13} />}<span className="tree-dot directory"><FolderOpen size={13} /></span><span title={rootPath}>{rootName}</span>{loading.has(rootPath) && <LoaderCircle className="spin" size={12} />}</button>{expanded.has(rootPath) && (children[rootPath] ?? []).map((item) => renderNode(item, 1))}</div>
}

export function ListItem({ icon, title, subtitle, selected, onClick }: { icon: React.ReactNode; title: string; subtitle: string; selected: boolean; onClick(): void }) {
  return <button className={`list-item ${selected ? 'selected' : ''}`} onClick={onClick}><span className="list-item-icon">{icon}</span><span className="list-item-copy"><strong>{title}</strong><small>{subtitle}</small></span><ChevronRight size={15} /></button>
}

export function PreviewContent({ preview }: { preview: PreviewResult }) {
  if (preview.kind === 'image' && preview.data) return <img className="preview-image" src={preview.data} alt={preview.name} />
  if (preview.kind === 'pdf' && preview.data) return <iframe className="preview-pdf" src={preview.data} title={preview.name} />
  if (preview.kind === 'media' && preview.data) return preview.mimeType.startsWith('video/') ? <video className="preview-media" controls src={preview.data} /> : <audio className="preview-audio" controls src={preview.data} />
  if (preview.kind === 'text') return <pre className="preview-text">{preview.text}</pre>
  return <div className="preview-metadata"><File size={28} /><strong>{preview.name}</strong><small>此文件类型仅提供元数据预览</small><small>{formatBytes(preview.size)}</small></div>
}
