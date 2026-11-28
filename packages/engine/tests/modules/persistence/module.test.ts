import { describe, expect, it } from 'vitest'

import { Game, MemoryPersistenceBackend, PersistenceModule } from '../../../source/index.js'

class TestGame extends Game {}

interface Counter {
  readonly n: number
}

function isCounter(data: unknown): data is Counter {
  return typeof data === 'object' && data !== null && 'n' in data && typeof data.n === 'number'
}

const counter = { version: 1, initial: (): Counter => ({ n: 1 }), validate: isCounter }

function create(): { module: PersistenceModule; backend: MemoryPersistenceBackend } {
  const backend = new MemoryPersistenceBackend()

  return { module: new PersistenceModule({ backend }), backend }
}

describe('PersistenceModule', () => {
  it('has a stable identifier and exposes its backend', () => {
    const { module, backend } = create()

    expect(module.identifier).toBe('org.js.euphoria.PersistenceModule')
    expect(module.backend).toBe(backend)
  })

  it('creates documents that save through its backend', async () => {
    const { module, backend } = create()
    const settings = module.document({ ...counter, key: 'settings' })
    settings.data.value = { n: 2 }
    await settings.save()

    expect(backend.entries.has('settings')).toBe(true)
  })

  it('rejects a document key that is used or inside a collection', () => {
    const { module } = create()
    module.document({ ...counter, key: 'settings' })
    module.collection({ ...counter, prefix: 'saves' })

    expect(() => module.document({ ...counter, key: 'settings' })).toThrow('already used')
    expect(() => module.document({ ...counter, key: 'saves/slot-1' })).toThrow('inside')
    expect(() => module.document({ ...counter, key: '' })).toThrow('must not be empty')
  })

  it('rejects collections that overlap documents or other collections', () => {
    const { module } = create()
    module.document({ ...counter, key: 'profiles/main' })
    module.collection({ ...counter, prefix: 'saves' })

    expect(() => module.collection({ ...counter, prefix: 'saves' })).toThrow('overlaps')
    expect(() => module.collection({ ...counter, prefix: 'saves/auto' })).toThrow('overlaps')
    expect(() => module.collection({ ...counter, prefix: 'profiles' })).toThrow('overlaps')
    expect(() => module.collection({ ...counter, prefix: 'savesX' })).not.toThrow()
  })

  it('waits for pending saves when flushed', async () => {
    const { module, backend } = create()
    const first = module.document({ ...counter, key: 'a' })
    const slots = module.collection({ ...counter, prefix: 'saves' })
    const saving = [first.save(), slots.document('x').save()]

    await module.flush()
    expect([...backend.entries.keys()].sort()).toEqual(['a', 'saves/x'])
    await Promise.all(saving)
  })

  it('destroys its backend, documents and collections', () => {
    const { module, backend } = create()
    const document = module.document({ ...counter, key: 'a' })
    const slot = module.collection({ ...counter, prefix: 'saves' }).document('x')
    module.destroy()

    expect(backend.destroyed).toBe(true)
    expect(document.destroyed).toBe(true)
    expect(slot.destroyed).toBe(true)
    expect(() => module.document({ ...counter, key: 'b' })).toThrow('destroyed')
  })

  it('refuses to be destroyed while the game runs it', () => {
    const { module } = create()
    const game = new TestGame([module])
    game.start()

    expect(() => {
      module.destroy()
    }).toThrow('while not idle')
    game.stop()
    module.destroy()
    expect(module.destroyed).toBe(true)
  })

  it('keeps its documents across stopping and restarting the game', async () => {
    const { module, backend } = create()
    const game = new TestGame([module])
    const document = module.document({ ...counter, key: 'a' })
    game.start()
    document.data.value = { n: 2 }
    await document.save()
    game.stop()
    game.start()

    expect(backend.entries.has('a')).toBe(true)
    expect(document.data.value).toEqual({ n: 2 })
    game.stop()
  })
})
