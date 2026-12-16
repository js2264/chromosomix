/**
 * A thrown value that is not an `Error`, across the worker boundary.
 *
 * `serialiseError` flattened one with `String`, which for an object is
 * `[object Object]` — and that is what the drawer printed when Emscripten's
 * file system refused a second mount of one address (§18.8): its `ErrnoError`
 * is a plain object with a `name` and an `errno`, and no message. A refusal a
 * reader cannot read is one they cannot report either.
 */

import { describe, expect, it } from 'vitest'

import { reviveError, serialiseError, thrownMessage } from '@/worker/protocol'

/** What Emscripten throws: not an `Error`, no message, a name and a number. */
function errnoError(errno: number): object {
  const err = Object.create(null) as Record<string, unknown>
  err['name'] = 'ErrnoError'
  err['errno'] = errno
  return err
}

describe('a thrown value that is not an Error', () => {
  it('is never sent as [object Object]', () => {
    const back = reviveError(serialiseError(errnoError(20)))
    expect(back.message).not.toContain('[object Object]')
    expect(back.message).toBe('the reader’s in-memory file system refused an operation (ErrnoError, errno 20)')
  })

  it('keeps an object’s own message, where it has one', () => {
    expect(thrownMessage({ message: 'the bucket said no' })).toBe('the bucket said no')
  })

  it('names an object by its name and code, else by what it holds', () => {
    expect(thrownMessage({ name: 'DOMException', code: 'ABORT_ERR' })).toBe('DOMException: ABORT_ERR')
    expect(thrownMessage({ reason: 'gone' })).toBe('error: {"reason":"gone"}')
    expect(thrownMessage({})).toBe('an unnamed error was thrown')
    // An object with no prototype, which `String` alone throws on.
    expect(thrownMessage(Object.create(null))).toBe('an unnamed error was thrown')
  })

  it('says a string or a number as it is, as before', () => {
    expect(thrownMessage('no such file')).toBe('no such file')
    expect(thrownMessage(42)).toBe('42')
    expect(reviveError(serialiseError('no such file')).message).toBe('no such file')
  })

  it('leaves an Error to its own message', () => {
    expect(reviveError(serialiseError(new Error('closed'))).message).toBe('closed')
  })
})
