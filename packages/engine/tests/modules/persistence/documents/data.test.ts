import { describe, expect, it } from 'vitest'

import {
  assertPersistable,
  MemoryPersistenceBackend,
  PersistenceDocument,
  Vector2,
} from '../../../../source/index.js'

describe('assertPersistable', () => {
  it('accepts everything JSON keeps', () => {
    const shared = { id: 1 }

    expect(() => {
      assertPersistable({
        text: 'a',
        count: 0,
        enabled: false,
        nothing: null,
        absent: undefined,
        list: [1, [shared, shared]],
        bare: Object.create(null) as object,
      })
    }).not.toThrow()
  })

  it.each([
    ['undefined', undefined, 'data'],
    ['a number that is not finite', { speed: Number.NaN }, 'data.speed'],
    ['infinity', [Number.POSITIVE_INFINITY], 'data[0]'],
    ['an undefined array item', { list: [undefined] }, 'data.list[0]'],
    ['a function', { run: () => 1 }, 'data.run'],
    ['a big integer', { big: 1n }, 'data.big'],
    ['a date', { when: new Date() }, 'data.when'],
    ['a map', { seen: new Map() }, 'data.seen'],
    ['a class instance', { position: new Vector2(1, 2) }, 'data.position'],
    ['a symbol key', { [Symbol('hidden')]: 1 }, 'data'],
  ])('rejects %s', (_name, value, path) => {
    expect(() => {
      assertPersistable(value)
    }).toThrow(`${path} `)
  })

  it('rejects a hole in an array', () => {
    const list: number[] = []
    list[1] = 1

    expect(() => {
      assertPersistable(list)
    }).toThrow('data[0] ')
  })

  it('rejects a value that refers back to itself', () => {
    const node: { self?: unknown } = {}
    node.self = node

    expect(() => {
      assertPersistable(node)
    }).toThrow('data.self refers back to itself')
  })
})

/*
 * Type tests. `pnpm typecheck` fails if any expected error stops being one, so
 * these cases only have to compile; at runtime they just construct documents.
 */
describe('PersistenceData', () => {
  const backend = new MemoryPersistenceBackend()
  const base = { key: 'k', version: 1 }

  it('accepts plain, optional, nested and recursive data', () => {
    interface Tree {
      readonly name: string
      readonly children: readonly Tree[]
      readonly kind: 'leaf' | 'branch' | null
      readonly note?: string
    }

    const document = new PersistenceDocument(backend, {
      ...base,
      initial: (): Tree => ({ name: 'root', children: [], kind: null }),
    })
    const checked = new PersistenceDocument(backend, {
      ...base,
      initial: (): Tree => ({ name: 'root', children: [], kind: null }),
      validate: (data: unknown): data is Tree => data !== null,
    })

    expect(document.data.value.name).toBe(checked.data.value.name)
  })

  it('rejects data JSON cannot keep when compiling', () => {
    interface Dated {
      readonly when: Date
    }

    interface Placed {
      readonly position: Vector2
    }

    interface Loose {
      readonly missing: string | undefined
    }

    const dated = new PersistenceDocument(backend, {
      ...base,
      // @ts-expect-error A date comes back from JSON as text.
      initial: (): Dated => ({ when: new Date() }),
    })
    const placed = new PersistenceDocument(backend, {
      ...base,
      // @ts-expect-error A class instance comes back without its methods.
      initial: (): Placed => ({ position: new Vector2(0, 0) }),
    })
    const loose = new PersistenceDocument(backend, {
      ...base,
      // @ts-expect-error A required property cannot be undefined; make it optional.
      initial: (): Loose => ({ missing: undefined }),
    })

    expect([dated, placed, loose]).toHaveLength(3)
  })
})
