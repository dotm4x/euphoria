import { describe, expect, it } from 'vitest'

import {
  MemoryPersistenceBackend,
  PersistenceCollection,
  type PersistenceCollectionOptions,
} from '../../../../source/index.js'

interface Slot {
  readonly level: number
}

function isSlot(data: unknown): data is Slot {
  return typeof data === 'object' && data !== null && 'level' in data
}

function create(
  backend: MemoryPersistenceBackend,
  options: Partial<PersistenceCollectionOptions<Slot>> = {},
): PersistenceCollection<Slot> {
  return new PersistenceCollection(backend, {
    prefix: 'saves',
    version: 1,
    initial: () => ({ level: 1 }),
    validate: isSlot,
    ...options,
  })
}

describe('PersistenceCollection', () => {
  it('rejects an empty prefix and one with slashes at its ends', () => {
    const backend = new MemoryPersistenceBackend()

    expect(() => create(backend, { prefix: '' })).toThrow('prefix')
    expect(() => create(backend, { prefix: '/saves' })).toThrow('prefix')
    expect(() => create(backend, { prefix: 'saves/' })).toThrow('prefix')
  })

  it('creates one document per identifier under the prefix', async () => {
    const backend = new MemoryPersistenceBackend()
    const collection = create(backend)
    const slot = collection.document('slot-1')

    expect(collection.document('slot-1')).toBe(slot)
    expect(collection.document('slot-2')).not.toBe(slot)
    expect(slot.key).toBe('saves/slot-1')

    slot.data.value = { level: 4 }
    await slot.save()
    expect(backend.entries.has('saves/slot-1')).toBe(true)
  })

  it('rejects identifiers that are empty or contain slashes', () => {
    const collection = create(new MemoryPersistenceBackend())

    expect(() => collection.document('')).toThrow('identifier')
    expect(() => collection.document('a/b')).toThrow('identifier')
  })

  it('lists the identifiers that have a stored value', async () => {
    const backend = new MemoryPersistenceBackend([
      ['saves/b', JSON.stringify({ version: 1, data: { level: 2 } })],
      ['saves/a', JSON.stringify({ version: 1, data: { level: 3 } })],
      ['savesX/c', '{}'],
      ['settings', '{}'],
    ])

    await expect(create(backend).list()).resolves.toEqual(['a', 'b'])
  })

  it('lists nothing before the first save and each slot afterwards', async () => {
    const collection = create(new MemoryPersistenceBackend())
    await expect(collection.list()).resolves.toEqual([])

    await collection.document('x').save()
    await expect(collection.list()).resolves.toEqual(['x'])
  })

  it('deletes a slot and restores its initial data', async () => {
    const collection = create(new MemoryPersistenceBackend())
    const slot = collection.document('x')
    slot.data.value = { level: 9 }
    await slot.save()
    await collection.delete('x')

    await expect(collection.list()).resolves.toEqual([])
    expect(slot.data.value).toEqual({ level: 1 })
  })

  it('shares migrations with every document', async () => {
    const backend = new MemoryPersistenceBackend([
      ['saves/x', JSON.stringify({ version: 1, data: 7 })],
    ])
    const collection = create(backend, {
      version: 2,
      migrations: [{ from: 1, migrate: (data) => ({ level: Number(data) }) }],
    })
    const slot = collection.document('x')

    await slot.load()
    expect(slot.data.value).toEqual({ level: 7 })
  })

  it('waits for the operations of every document when flushed', async () => {
    const backend = new MemoryPersistenceBackend()
    const collection = create(backend)
    const saving = [collection.document('a').save(), collection.document('b').save()]

    await collection.flush()
    expect(backend.entries.size).toBe(2)
    await Promise.all(saving)
  })

  it('destroys its documents', () => {
    const collection = create(new MemoryPersistenceBackend())
    const slot = collection.document('x')
    collection.destroy()

    expect(slot.destroyed).toBe(true)
    expect(() => collection.document('x')).toThrow('destroyed')
  })
})
