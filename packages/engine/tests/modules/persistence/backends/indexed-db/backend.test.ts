import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'

import { IndexedDbPersistenceBackend, PersistenceDocument } from '../../../../../source/index.js'

function create(
  factory: IDBFactory = new IDBFactory(),
  name = 'game',
): IndexedDbPersistenceBackend {
  return new IndexedDbPersistenceBackend({ name, factory })
}

describe('IndexedDbPersistenceBackend', () => {
  it('rejects an empty database name', () => {
    expect(() => new IndexedDbPersistenceBackend({ name: ' ' })).toThrow('must not be empty')
  })

  it('stores, reads and removes values', async () => {
    const backend = create()

    await expect(backend.get('a')).resolves.toBeUndefined()
    await backend.set('a', 'one')
    await expect(backend.get('a')).resolves.toBe('one')
    await backend.set('a', 'two')
    await expect(backend.get('a')).resolves.toBe('two')
    await backend.delete('a')
    await expect(backend.get('a')).resolves.toBeUndefined()
    backend.destroy()
  })

  it('removes an absent key without failing', async () => {
    const backend = create()

    await expect(backend.delete('missing')).resolves.toBeUndefined()
    backend.destroy()
  })

  it('lists keys in ascending order, optionally by prefix', async () => {
    const backend = create()
    await backend.set('saves/b', '1')
    await backend.set('settings', '2')
    await backend.set('saves/a', '3')

    await expect(backend.keys()).resolves.toEqual(['saves/a', 'saves/b', 'settings'])
    await expect(backend.keys('saves/')).resolves.toEqual(['saves/a', 'saves/b'])
    await expect(backend.keys('none')).resolves.toEqual([])
    backend.destroy()
  })

  it('keeps values for a later backend on the same database', async () => {
    const factory = new IDBFactory()
    const first = create(factory)
    await first.set('a', 'kept')
    first.destroy()

    const second = create(factory)
    await expect(second.get('a')).resolves.toBe('kept')
    second.destroy()
  })

  it('keeps databases of different names apart', async () => {
    const factory = new IDBFactory()
    const first = create(factory, 'one')
    const second = create(factory, 'two')
    await first.set('a', '1')

    await expect(second.get('a')).resolves.toBeUndefined()
    first.destroy()
    second.destroy()
  })

  it('rejects an aborted operation without changing anything', async () => {
    const backend = create()
    const controller = new AbortController()
    controller.abort(new Error('cancelled'))

    await expect(backend.set('a', '1', controller.signal)).rejects.toThrow('cancelled')
    await expect(backend.get('a', controller.signal)).rejects.toThrow('cancelled')
    await expect(backend.get('a')).resolves.toBeUndefined()
    backend.destroy()
  })

  it('rejects operations once destroyed', async () => {
    const backend = create()
    await backend.set('a', '1')
    backend.destroy()

    await expect(backend.get('a')).rejects.toThrow('destroyed')
    await expect(backend.set('a', '2')).rejects.toThrow('destroyed')
  })

  it('rejects when IndexedDB is not available', async () => {
    const backend = new IndexedDbPersistenceBackend({ name: 'game' })

    await expect(backend.get('a')).rejects.toThrow('not available')
    backend.destroy()
  })

  it('stores a persistence document across backends', async () => {
    const factory = new IDBFactory()
    const options = {
      key: 'settings',
      version: 1,
      initial: () => ({ volume: 1 }),
      validate: (data: unknown): data is { volume: number } =>
        typeof data === 'object' && data !== null && 'volume' in data,
    }
    const first = create(factory)
    const saved = new PersistenceDocument(first, options)
    saved.data.value = { volume: 0.4 }
    await saved.save()
    first.destroy()

    const second = create(factory)
    const loaded = new PersistenceDocument(second, options)
    await expect(loaded.load()).resolves.toBe(true)
    expect(loaded.data.value).toEqual({ volume: 0.4 })
    second.destroy()
  })
})
