import { describe, expect, it } from 'vitest'
import { isPersistedState, validateClassification, validateSuggestions } from '../src/shared/validation'

describe('AI suggestion validation', () => {
  it('accepts known identifiers and clamps confidence', () => {
    const result = validateSuggestions({ suggestions: [{ fileId: 'f1', targetFolderId: 'd1', reason: '匹配', confidence: 2 }] }, new Set(['f1']), new Set(['d1']))
    expect(result).toEqual([{ fileId: 'f1', targetFolderId: 'd1', newFolderName: null, reason: '匹配', confidence: 1, selected: true }])
  })

  it('drops invented paths and unknown identifiers', () => {
    const result = validateSuggestions({ suggestions: [{ fileId: 'unknown', newFolderName: '资料' }, { fileId: 'f1', targetFolderId: 'not-real' }] }, new Set(['f1']), new Set())
    expect(result).toEqual([])
  })
})

describe('persisted state validation', () => {
  it('rejects incompatible versions', () => expect(isPersistedState({ version: 2, workspaces: [] })).toBe(false))
})

describe('unified AI classification validation', () => {
  it('accepts folder suggestions only for known modules and keeps tag proposals', () => {
    const result = validateClassification({
      fileSuggestions: [{ fileId: 'f1', targetFolderId: 'd1', confidence: .8 }],
      folderSuggestions: [
        { folderId: 'd1', targetContainerId: 'c1', confidence: .7, suggestedTags: ['资料', '资料'] },
        { folderId: 'invented', targetContainerId: 'c1', confidence: 1 }
      ]
    }, new Set(['f1']), new Set(['d1']), new Set(['c1']))
    expect(result.fileSuggestions[0].targetFolderId).toBe('d1')
    expect(result.folderSuggestions).toHaveLength(1)
    expect(result.folderSuggestions[0].suggestedTags).toEqual(['资料', '资料'])
  })
})
