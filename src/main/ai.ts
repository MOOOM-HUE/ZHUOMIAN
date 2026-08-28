import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { AiFileInput, AiFolderInput, AppSettings, SuperContainer } from '../shared/types'
import { validateClassification } from '../shared/validation'
import { readApiKey } from './storage'

const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.csv', '.json', '.xml', '.html', '.css', '.js', '.ts', '.tsx', '.jsx', '.py', '.java', '.c', '.cpp', '.h', '.log', '.ini', '.yaml', '.yml'])

export function normalizeBaseUrl(value: string): string {
  const url = new URL(value.trim())
  if (url.protocol !== 'https:') throw new Error('AI 地址必须使用 HTTPS')
  return url.toString().replace(/\/$/, '')
}

export async function readTextSnippet(file: AiFileInput): Promise<string | undefined> {
  if (file.size > 5 * 1024 * 1024 || !TEXT_EXTENSIONS.has(file.extension.toLowerCase())) return undefined
  const handle = await fs.open(path.resolve(file.path), 'r')
  try {
    const buffer = Buffer.alloc(8192)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    const value = buffer.subarray(0, bytesRead).toString('utf8').replace(/\u0000/g, '')
    return value.includes('\uFFFD') ? undefined : value
  } finally { await handle.close() }
}

function extractJson(content: string): unknown {
  const cleaned = content.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  return JSON.parse(cleaned)
}

async function request(settings: Pick<AppSettings, 'baseUrl' | 'model'>, messages: Array<{ role: string; content: string }>, maxTokens = 1800): Promise<string> {
  const key = await readApiKey()
  const response = await fetch(`${normalizeBaseUrl(settings.baseUrl)}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: settings.model.trim(), messages, temperature: 0.1, max_tokens: maxTokens, response_format: { type: 'json_object' } })
  })
  if (!response.ok) throw new Error(`AI 服务返回 ${response.status}，请检查模型、地址和密钥`)
  const data = await response.json() as { choices?: Array<{ message?: { content?: string } }> }
  const content = data.choices?.[0]?.message?.content
  if (!content) throw new Error('AI 没有返回有效内容')
  return content
}

export async function testAi(settings: Pick<AppSettings, 'baseUrl' | 'model'>): Promise<{ ok: boolean; message: string }> {
  try {
    await request(settings, [{ role: 'user', content: '只返回 JSON：{"ok":true}' }], 32)
    return { ok: true, message: '连接成功' }
  } catch (error) { return { ok: false, message: error instanceof Error ? error.message : '连接失败' } }
}

export async function classify(files: AiFileInput[], folders: AiFolderInput[], containers: Pick<SuperContainer, 'id' | 'name'>[], settings: Pick<AppSettings, 'baseUrl' | 'model' | 'aiInstructions'>, memory: Record<string, string> = {}): Promise<import('../shared/types').AiClassificationResult> {
  if (!files.length && !folders.length) return { fileSuggestions: [], folderSuggestions: [] }
  const enriched = await Promise.all(files.slice(0, 100).map(async (file) => ({ id: file.id, name: file.name, extension: file.extension, size: file.size, snippet: await readTextSnippet(file).catch(() => undefined) })))
  const prompt = `你是本地文件分类助手。请同时完成两类建议：文件放入已有文件夹，文件夹模块放入已有大大文件夹。不得生成或猜测磁盘路径。可选地为每项提出最多 10 个简短标签。返回严格 JSON：{"fileSuggestions":[{"fileId":"...","targetFolderId":"已有文件夹ID或null","newFolderName":"新文件夹名称或null","reason":"简短理由","confidence":0到1,"suggestedTags":["标签"]}],"folderSuggestions":[{"folderId":"...","targetContainerId":"已有大大文件夹ID或null","newContainerName":"新大大文件夹名称或null","newContainerPath":["可选的层级名称"],"reason":"简短理由","confidence":0到1,"suggestedTags":["标签"]}]}。每个文件或文件夹只能出现一次。\n用户自定义分类指令：${settings.aiInstructions?.trim() || '无'}\n历史分类记忆（仅供参考）：${JSON.stringify(memory)}\n已有大大文件夹：${JSON.stringify(containers)}\n已有文件夹模块：${JSON.stringify(folders)}\n文件：${JSON.stringify(enriched)}`
  const content = await request(settings, [{ role: 'system', content: '仅输出要求的 JSON，不执行任何文件操作。' }, { role: 'user', content: prompt }])
  return validateClassification(extractJson(content), new Set(files.map((file) => file.id)), new Set(folders.map((folder) => folder.id)), new Set(containers.map((container) => container.id)))
}
