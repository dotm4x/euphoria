import { describe, expect, it } from 'vitest'

import { conformToShape } from '../../../../source/index.js'

describe('conformToShape', () => {
  const template = { volume: 1, muted: false, name: 'a', video: { scale: 2, vsync: true } }

  it('accepts a value of the same shape', () => {
    const value = { volume: 0, muted: true, name: '', video: { scale: 1, vsync: false } }

    expect(conformToShape(template, value)).toEqual(value)
  })

  it('fills missing properties from the template, also in nested objects', () => {
    expect(conformToShape(template, { volume: 0.5, video: { scale: 1 } })).toEqual({
      volume: 0.5,
      muted: false,
      name: 'a',
      video: { scale: 1, vsync: true },
    })
  })

  it('keeps properties the template does not have', () => {
    expect(conformToShape({ a: 1 }, { a: 2, old: 'x' })).toEqual({ a: 2, old: 'x' })
  })

  it.each([
    ['a different primitive', { volume: 'loud' }, 'data.volume should be a number'],
    ['a nested difference', { video: { vsync: 1 } }, 'data.video.vsync should be a boolean'],
    ['null for a value', { name: null }, 'data.name should be a string'],
    ['a primitive for an object', { video: 3 }, 'data.video should be an object'],
    ['an array for an object', { video: [] }, 'data.video should be an object'],
  ])('rejects %s', (_name, value, message) => {
    expect(() => conformToShape(template, value)).toThrow(message)
  })

  it('rejects a value that is not an object at the top', () => {
    expect(() => conformToShape(template, null)).toThrow('data should be an object')
  })

  it('accepts anything where the template is null', () => {
    expect(conformToShape({ last: null }, { last: 'level-3' })).toEqual({ last: 'level-3' })
  })

  it('accepts any entry of an empty object', () => {
    expect(conformToShape({ scores: {} }, { scores: { one: 1 } })).toEqual({
      scores: { one: 1 },
    })
  })

  it('accepts any item of an empty array', () => {
    expect(conformToShape({ list: [] }, { list: [1, 'a'] })).toEqual({ list: [1, 'a'] })
  })

  it('requires each array item to match one of the template items', () => {
    const mixed = { list: [1, 'a'] }

    expect(conformToShape(mixed, { list: ['b', 2, 3] })).toEqual({ list: ['b', 2, 3] })
    expect(() => conformToShape(mixed, { list: [1, true] })).toThrow('data.list[1]')
    expect(() => conformToShape(mixed, { list: 'a' })).toThrow('data.list should be an array')
  })

  it('does not fill properties that array items are missing', () => {
    const items = { items: [{ id: 'sword', count: 1 }] }

    expect(() => conformToShape(items, { items: [{ id: 'bow' }] })).toThrow('data.items[0]')
  })
})
