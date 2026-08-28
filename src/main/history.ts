import { app } from 'electron'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { OperationRecord } from '../shared/types'

const filePath = () => path.join(app.getPath('userData'), 'operation-history.json')
export async function loadHistory(): Promise<OperationRecord[]> {
  try { const value = JSON.parse(await fs.readFile(filePath(), 'utf8')) as OperationRecord[]; return Array.isArray(value) ? value.slice(-200) : [] } catch { return [] }
}
export async function recordOperation(record: OperationRecord): Promise<void> {
  const history = await loadHistory(); history.push(record)
  await fs.mkdir(path.dirname(filePath()), { recursive: true })
  await fs.writeFile(filePath(), JSON.stringify(history.slice(-200), null, 2), 'utf8')
}
export async function markUndone(id: string): Promise<void> {
  const history = await loadHistory(); const item = history.find((entry) => entry.id === id); if (item) item.status = 'undone'
  await fs.writeFile(filePath(), JSON.stringify(history.slice(-200), null, 2), 'utf8')
}
