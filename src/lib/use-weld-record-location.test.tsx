import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWeldRecordLocation } from './use-weld-record-location'
import { DEFAULT_JOINT_PICTURE_INTENT } from './joint-picture-navigation'
import type { WeldRow } from './dispatcher-types'
import type { EditingState } from './home-state'

const { load } = vi.hoisted(() => ({ load: vi.fn() }))
vi.mock('@/server/weld-read-api', () => ({ getWeldJointById: load }))

function locate(search: string) {
  window.history.replaceState(null, '', '/journal' + search)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

function mount(read = true, edit = true) {
  return renderHook(() => {
    const [chainRecord, setChainRecord] = useState<WeldRow | null>(null)
    const [editing, setEditing] = useState<EditingState | null>(null)
    const [message, setMessage] = useState('')
    useWeldRecordLocation({ chainRecord, chainRows: [], chainPictureIntent: DEFAULT_JOINT_PICTURE_INTENT,
      setChainRecord, editing, setEditing, read, edit, editorPath: true, picturePath: true, setMessage })
    return { chainRecord, editing, message }
  })
}

beforeEach(() => { load.mockReset(); locate('') })
afterEach(() => { cleanup(); window.history.replaceState(null, '', '/') })

describe('weld location', () => {
  it('does not request an inaccessible record or a malformed id', async () => {
    locate('?joint=17&editor=17')
    const denied = mount(false, false)
    await waitFor(() => expect(denied.result.current.message).toContain('прав'))
    expect(load).not.toHaveBeenCalled()
    denied.unmount()
    locate('?joint=2147483648')
    const invalid = mount()
    await waitFor(() => expect(invalid.result.current.message).toContain('недоступен'))
    expect(load).not.toHaveBeenCalled()
  })

  it.each(['joint', 'editor'] as const)('hides the previous %s while loading and ignores a late response after Back', async key => {
    let resolve!: (row: WeldRow) => void
    const pending = new Promise<WeldRow>(done => { resolve = done })
    load.mockResolvedValueOnce({ id: 11 }).mockReturnValueOnce(pending)
    locate('?' + key + '=11')
    const { result } = mount()
    const id = () => key === 'joint' ? result.current.chainRecord?.id : result.current.editing?.record.id
    await waitFor(() => expect(id()).toBe(11))
    act(() => locate('?' + key + '=11&' + (key === 'joint' ? 'jointTab=line' : 'editTab=control')))
    expect(load).toHaveBeenCalledTimes(1)
    act(() => locate('?' + key + '=12'))
    expect(id()).toBeUndefined()
    expect(load).toHaveBeenCalledTimes(2)
    const signal = load.mock.calls[1][0].signal as AbortSignal
    act(() => locate(''))
    expect(signal.aborted).toBe(true)
    await act(async () => { resolve({ id: 12 } as WeldRow); await pending })
    expect(id()).toBeUndefined()
  })
})
