import { describe, expect, it, vi } from 'vitest'

import {
  MemoryPersistenceBackend,
  PersistenceDocument,
  type PersistenceDocumentOptions,
  PersistenceState,
} from '../../../../source/index.js'

interface Settings {
  readonly volume: number
}

function isSettings(data: unknown): data is Settings {
  return (
    typeof data === 'object' && data !== null && 'volume' in data && typeof data.volume === 'number'
  )
}

interface Mix {
  readonly volume: number
  readonly muted: boolean
}

function isMix(data: unknown): data is Mix {
  return isSettings(data) && 'muted' in data && typeof data.muted === 'boolean'
}

function create(
  backend: MemoryPersistenceBackend,
  options: Partial<PersistenceDocumentOptions<Settings>> = {},
): PersistenceDocument<Settings> {
  return new PersistenceDocument(backend, {
    key: 'settings',
    version: 1,
    initial: () => ({ volume: 1 }),
    validate: isSettings,
    ...options,
  })
}

describe('PersistenceDocument', () => {
  describe('safety', () => {
    const stored = JSON.stringify({ version: 1, data: { volume: 0.5 } })

    it('keeps the stored value when the data cannot be saved', async () => {
      const backend = new MemoryPersistenceBackend([['settings', stored]])
      const document = create(backend)
      document.data.value = { volume: Number.NaN }

      await expect(document.save()).rejects.toThrow('data.volume')
      expect(document.error.value?.message).toContain("'settings' cannot be saved")
      expect(backend.entries.get('settings')).toBe(stored)
    })

    it('does not save data that fails validation', async () => {
      const backend = new MemoryPersistenceBackend([['settings', stored]])
      const document = create(backend, {
        validate: (data): data is Settings => isSettings(data) && data.volume <= 1,
      })
      document.data.value = { volume: 2 }

      await expect(document.save()).rejects.toThrow('failed validation')
      expect(backend.entries.get('settings')).toBe(stored)
    })
  })

  describe('automatic validation', () => {
    const options = {
      key: 'settings',
      version: 1,
      initial: () => ({ volume: 1, muted: false }),
    }

    function stored(data: unknown): MemoryPersistenceBackend {
      return new MemoryPersistenceBackend([['settings', JSON.stringify({ version: 1, data })]])
    }

    it('loads data shaped like the initial value and fills what is missing', async () => {
      const document = new PersistenceDocument(stored({ volume: 0.5 }), options)

      await expect(document.load()).resolves.toBe(true)
      expect(document.data.value).toEqual({ volume: 0.5, muted: false })
    })

    it('rejects stored data of another shape', async () => {
      const document = new PersistenceDocument(stored({ volume: 'loud' }), options)

      await expect(document.load()).rejects.toThrow('data.volume should be a number')
      expect(document.data.value).toEqual({ volume: 1, muted: false })
    })

    it('does not save data of another shape', async () => {
      const backend = stored({ volume: 0.5, muted: true })
      const before = backend.entries.get('settings')
      const document = new PersistenceDocument(backend, options)
      document.data.value = JSON.parse('{"volume":"loud","muted":false}') as {
        volume: number
        muted: boolean
      }

      await expect(document.save()).rejects.toThrow('cannot be saved')
      expect(backend.entries.get('settings')).toBe(before)
    })

    it('leaves the whole check to a validator when there is one', async () => {
      const document = new PersistenceDocument(stored({ volume: 0.5 }), {
        ...options,
        validate: (data: unknown): data is { volume: number; muted: boolean } => data !== null,
      })

      await document.load()
      expect(document.data.value).toEqual({ volume: 0.5 })
    })
  })

  describe('construction', () => {
    it('starts with the initial value, idle and without error', () => {
      const document = create(new MemoryPersistenceBackend())

      expect(document.data.value).toEqual({ volume: 1 })
      expect(document.state.value).toBe(PersistenceState.idle)
      expect(document.error.value).toBeUndefined()
      expect(document.key).toBe('settings')
      expect(document.version).toBe(1)
    })

    it('rejects an empty key and an invalid version', () => {
      const backend = new MemoryPersistenceBackend()

      expect(() => create(backend, { key: ' ' })).toThrow('must not be empty')
      expect(() => create(backend, { version: 0 })).toThrow(RangeError)
      expect(() => create(backend, { version: 1.5 })).toThrow(RangeError)
    })

    it('rejects migrations that are not a consecutive chain ending below the version', () => {
      const backend = new MemoryPersistenceBackend()
      const migrate = (data: unknown): unknown => data

      expect(() => create(backend, { version: 3, migrations: [{ from: 1, migrate }] })).toThrow(
        'consecutive',
      )
      expect(() =>
        create(backend, {
          version: 4,
          migrations: [
            { from: 1, migrate },
            { from: 3, migrate },
          ],
        }),
      ).toThrow('consecutive')
      expect(() =>
        create(backend, {
          version: 3,
          migrations: [
            { from: 2, migrate },
            { from: 2, migrate },
          ],
        }),
      ).toThrow('two migrations')
      expect(() => create(backend, { version: 2, migrations: [{ from: 2, migrate }] })).toThrow(
        'consecutive',
      )
    })
  })

  describe('load and save', () => {
    it('reports an empty store and keeps the data', async () => {
      const document = create(new MemoryPersistenceBackend())

      await expect(document.load()).resolves.toBe(false)
      expect(document.data.value).toEqual({ volume: 1 })
    })

    it('round-trips the data through the backend', async () => {
      const backend = new MemoryPersistenceBackend()
      const first = create(backend)
      first.data.value = { volume: 0.25 }
      await first.save()

      expect(JSON.parse(backend.entries.get('settings') ?? '')).toEqual({
        version: 1,
        data: { volume: 0.25 },
      })

      const second = create(backend)
      await expect(second.load()).resolves.toBe(true)
      expect(second.data.value).toEqual({ volume: 0.25 })
    })

    it('publishes the state while an operation runs', async () => {
      const document = create(new MemoryPersistenceBackend())
      const states: PersistenceState[] = []
      document.state.connect(({ value }) => states.push(value))

      await document.save()
      await document.load()

      expect(states).toEqual([
        PersistenceState.saving,
        PersistenceState.idle,
        PersistenceState.loading,
        PersistenceState.idle,
      ])
    })

    it('rejects an aborted operation and publishes the error', async () => {
      const document = create(new MemoryPersistenceBackend())
      const controller = new AbortController()
      controller.abort(new Error('cancelled'))

      await expect(document.save(controller.signal)).rejects.toThrow('cancelled')
      expect(document.error.value?.message).toBe('cancelled')

      await document.save()
      expect(document.error.value).toBeUndefined()
    })

    it('rejects when called on a destroyed document', () => {
      const document = create(new MemoryPersistenceBackend())
      document.destroy()

      expect(() => document.load()).toThrow('destroyed')
      expect(() => document.save()).toThrow('destroyed')
      expect(() => document.delete()).toThrow('destroyed')
    })
  })

  describe('migrations', () => {
    const migrations = [
      { from: 1, migrate: (data: unknown) => ({ volume: Number(data) / 100 }) },
      {
        from: 2,
        migrate: (data: unknown) => ({ ...(data as object), muted: false }),
      },
    ]

    it('upgrades an older value step by step', async () => {
      const backend = new MemoryPersistenceBackend([
        ['settings', JSON.stringify({ version: 1, data: 50 })],
      ])
      const document = new PersistenceDocument(backend, {
        key: 'settings',
        version: 3,
        initial: () => ({ volume: 1, muted: false }),
        validate: isMix,
        migrations,
      })

      await expect(document.load()).resolves.toBe(true)
      expect(document.data.value).toEqual({ volume: 0.5, muted: false })
      expect(JSON.parse(backend.entries.get('settings') ?? '').version).toBe(1)
    })

    it('rejects a value older than the first migration', async () => {
      const backend = new MemoryPersistenceBackend([
        ['settings', JSON.stringify({ version: 1, data: 50 })],
      ])
      const document = new PersistenceDocument(backend, {
        key: 'settings',
        version: 3,
        initial: () => ({ volume: 1, muted: false }),
        validate: isMix,
        migrations: migrations.slice(1),
      })

      await expect(document.load()).rejects.toThrow('no migration from version 1')
      expect(document.data.value).toEqual({ volume: 1, muted: false })
    })
  })

  describe('corrupt and newer values', () => {
    it('rejects text that is not JSON and keeps the data', async () => {
      const document = create(new MemoryPersistenceBackend([['settings', '{']]))

      await expect(document.load()).rejects.toThrow('not valid JSON')
      expect(document.data.value).toEqual({ volume: 1 })
      expect(document.error.value).toBeInstanceOf(Error)
    })

    it('rejects JSON without a version and data', async () => {
      const document = create(
        new MemoryPersistenceBackend([['settings', JSON.stringify({ volume: 1 })]]),
      )

      await expect(document.load()).rejects.toThrow('version and data')
    })

    it('rejects data that fails validation', async () => {
      const document = create(
        new MemoryPersistenceBackend([
          ['settings', JSON.stringify({ version: 1, data: { volume: 'loud' } })],
        ]),
      )

      await expect(document.load()).rejects.toThrow('failed validation')
      expect(document.data.value).toEqual({ volume: 1 })
    })

    it('accepts data that passes validation', async () => {
      const document = create(
        new MemoryPersistenceBackend([
          ['settings', JSON.stringify({ version: 1, data: { volume: 0.5 } })],
        ]),
      )

      await expect(document.load()).resolves.toBe(true)
      expect(document.data.value).toEqual({ volume: 0.5 })
    })

    it('refuses to overwrite a value saved by a newer version until it is deleted', async () => {
      const newer = JSON.stringify({ version: 2, data: { volume: 0.1 } })
      const backend = new MemoryPersistenceBackend([['settings', newer]])
      const document = create(backend)

      await expect(document.load()).rejects.toThrow('newer')
      await expect(document.save()).rejects.toThrow('delete it to overwrite')
      expect(backend.entries.get('settings')).toBe(newer)

      await document.delete()
      await document.save()
      expect(JSON.parse(backend.entries.get('settings') ?? '').version).toBe(1)
    })
  })

  describe('ordering', () => {
    it('merges saves requested while another write is in flight into one write', async () => {
      const backend = new MemoryPersistenceBackend()
      const writes: string[] = []
      const set = backend.set.bind(backend)
      let release = (): void => undefined
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      backend.set = (key, value, signal) => {
        writes.push(value)

        return gate.then(() => set(key, value, signal))
      }

      const document = create(backend)
      document.data.value = { volume: 0.1 }
      const first = document.save()
      await vi.waitFor(() => {
        expect(writes).toHaveLength(1)
      })

      document.data.value = { volume: 0.2 }
      const second = document.save()
      document.data.value = { volume: 0.3 }
      const third = document.save()
      release()
      await Promise.all([first, second, third])

      expect(second).toBe(third)
      expect(second).not.toBe(first)
      expect(writes).toHaveLength(2)
      expect(JSON.parse(writes[0] ?? '').data).toEqual({ volume: 0.1 })
      expect(JSON.parse(writes[1] ?? '').data).toEqual({ volume: 0.3 })
    })

    it('merges saves requested before the first write starts', async () => {
      const backend = new MemoryPersistenceBackend()
      const document = create(backend)
      document.data.value = { volume: 0.1 }
      const first = document.save()
      document.data.value = { volume: 0.2 }
      const second = document.save()
      await Promise.all([first, second])

      expect(second).toBe(first)
      expect(JSON.parse(backend.entries.get('settings') ?? '').data).toEqual({ volume: 0.2 })
    })

    it('runs operations in the order they were requested', async () => {
      const backend = new MemoryPersistenceBackend()
      const document = create(backend)
      document.data.value = { volume: 0.5 }

      const saved = document.save()
      const loaded = document.load()
      await Promise.all([saved, loaded])

      await expect(loaded).resolves.toBe(true)
    })

    it('flushes after failed operations without rejecting', async () => {
      const document = create(new MemoryPersistenceBackend([['settings', '{']]))
      const loading = document.load()

      await expect(document.flush()).resolves.toBeUndefined()
      await expect(loading).rejects.toThrow('not valid JSON')
    })
  })

  describe('delete', () => {
    it('removes the stored value and restores the initial data', async () => {
      const backend = new MemoryPersistenceBackend()
      const document = create(backend)
      document.data.value = { volume: 0.2 }
      await document.save()
      await document.delete()

      expect(backend.entries.has('settings')).toBe(false)
      expect(document.data.value).toEqual({ volume: 1 })
    })
  })

  describe('destruction', () => {
    it('destroys its stores and ignores an operation that ends afterwards', async () => {
      const document = create(new MemoryPersistenceBackend())
      const saving = document.save()
      document.destroy()

      await expect(saving).rejects.toThrow('destroyed')
      expect(document.state.destroyed).toBe(true)
      expect(document.data.destroyed).toBe(true)
    })
  })
})
