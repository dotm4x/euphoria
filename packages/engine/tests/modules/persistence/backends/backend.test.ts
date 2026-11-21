import { describe, expect, it } from 'vitest'

import { PersistenceBackend } from '../../../../source/index.js'

class TestBackend extends PersistenceBackend {
  public constructor(identifier: string) {
    super(identifier)
  }

  public get(): Promise<string | undefined> {
    return Promise.resolve(undefined)
  }

  public set(): Promise<void> {
    return Promise.resolve()
  }

  public delete(): Promise<void> {
    return Promise.resolve()
  }

  public keys(): Promise<readonly string[]> {
    return Promise.resolve([])
  }
}

describe('PersistenceBackend', () => {
  it('keeps its identifier', () => {
    expect(new TestBackend('test').identifier).toBe('test')
  })

  it('rejects an empty identifier', () => {
    expect(() => new TestBackend('')).toThrow('must not be empty')
    expect(() => new TestBackend('  ')).toThrow('must not be empty')
  })
})
