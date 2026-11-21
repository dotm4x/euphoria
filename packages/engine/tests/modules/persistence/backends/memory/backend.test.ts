import { describe, expect, it } from 'vitest'

import { MemoryPersistenceBackend } from '../../../../../source/index.js'

describe('MemoryPersistenceBackend', () => {
  it('stores, reads and removes values', async () => {
    const backend = new MemoryPersistenceBackend()

    await expect(backend.get('a')).resolves.toBeUndefined()
    await backend.set('a', 'one')
    await expect(backend.get('a')).resolves.toBe('one')
    await backend.set('a', 'two')
    await expect(backend.get('a')).resolves.toBe('two')
    await backend.delete('a')
    await expect(backend.get('a')).resolves.toBeUndefined()
  })

  it('removes an absent key without failing', async () => {
    await expect(new MemoryPersistenceBackend().delete('missing')).resolves.toBeUndefined()
  })

  it('lists keys in ascending order, optionally by prefix', async () => {
    const backend = new MemoryPersistenceBackend([
      ['saves/b', '1'],
      ['settings', '2'],
      ['saves/a', '3'],
    ])

    await expect(backend.keys()).resolves.toEqual(['saves/a', 'saves/b', 'settings'])
    await expect(backend.keys('saves/')).resolves.toEqual(['saves/a', 'saves/b'])
    await expect(backend.keys('none')).resolves.toEqual([])
  })

  it('exposes a copy of its entries', async () => {
    const backend = new MemoryPersistenceBackend([['a', '1']])
    const entries = new Map(backend.entries)
    await backend.set('b', '2')

    expect(entries.size).toBe(1)
    expect(backend.entries.get('b')).toBe('2')
  })

  it('rejects an aborted operation without changing anything', async () => {
    const backend = new MemoryPersistenceBackend()
    const controller = new AbortController()
    controller.abort(new Error('cancelled'))

    await expect(backend.set('a', '1', controller.signal)).rejects.toThrow('cancelled')
    await expect(backend.get('a', controller.signal)).rejects.toThrow('cancelled')
    await expect(backend.delete('a', controller.signal)).rejects.toThrow('cancelled')
    await expect(backend.keys('', controller.signal)).rejects.toThrow('cancelled')
    expect(backend.entries.size).toBe(0)
  })

  it('rejects operations once destroyed', async () => {
    const backend = new MemoryPersistenceBackend([['a', '1']])
    backend.destroy()

    await expect(backend.get('a')).rejects.toThrow('destroyed')
    await expect(backend.set('a', '2')).rejects.toThrow('destroyed')
    expect(backend.entries.size).toBe(0)
  })
})
