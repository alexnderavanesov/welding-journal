import { beforeEach, describe, expect, it, vi } from 'vitest'
import { loadWorkspaceDocument, parseWorkspaceDocument } from './workspace-document'

const { generated, system } = vi.hoisted(() => ({ generated: vi.fn(), system: vi.fn() }))
vi.mock('./generated-document-storage', () => ({ loadGeneratedDocumentHistoryGrid: generated }))
vi.mock('./system-document-storage', () => ({ loadSystemDocumentHistoryGrid: system }))

describe('saved document addresses', () => {
  beforeEach(() => { generated.mockReset(); system.mockReset() })

  it('requires an exact positive ID, including its document family', () => {
    expect(parseWorkspaceDocument('system-42')).toEqual({ kind: 'system', id: 42 })
    expect(parseWorkspaceDocument('generated-42')).toEqual({ kind: 'generated', id: 42 })
    for (const value of ['42', 'system-0', 'generated-01', 'system-2.5', 'system-3-4', 'unknown-4', 'generated-2147483648', 'system-9007199254740992']) {
      expect(parseWorkspaceDocument(value)).toBeNull()
    }
  })

  it('reads one matching generated document independently of the current list page', async () => {
    const record = { id: 250, type: 'checklist' }
    generated.mockResolvedValue({ rows: [record], total: 1 })
    await expect(loadWorkspaceDocument({ kind: 'generated', id: 250 })).resolves.toEqual({ kind: 'generated', record })
    expect(generated).toHaveBeenCalledWith(expect.objectContaining({ startRow: 0, endRow: 1, documentId: 250 }))
    expect(system).not.toHaveBeenCalled()
  })

  it('rejects missing IDs and same-title records of a different system type', async () => {
    const ref = { kind: 'system' as const, id: 42 }
    system.mockResolvedValueOnce({ rows: [], total: 0 })
      .mockResolvedValueOnce({ rows: [{ documentId: 43, title: 'Акт', type: 'pstoConclusion' }], total: 1 })
      .mockResolvedValueOnce({ rows: [{ documentId: 42, title: 'Акт', type: 'lnkConclusion' }], total: 1 })
    for (let attempt = 0; attempt < 3; attempt++) await expect(loadWorkspaceDocument(ref, 'pstoConclusion')).rejects.toThrow('не найден')
    await expect(loadWorkspaceDocument(ref)).rejects.toThrow('не найден')
    expect(system).toHaveBeenCalledTimes(3)
  })
})
