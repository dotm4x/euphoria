/**
 * `TData` with everything JSON cannot keep replaced by `never`.
 *
 * Strings, numbers, booleans, `null`, arrays and plain objects of those survive
 * a round trip. Functions, `bigint`, symbols and required `undefined` values do
 * not, and neither do dates, maps, sets or instances with methods.
 */
export type PersistenceData<TData> = TData extends boolean | number | string | null
  ? TData
  : TData extends bigint | symbol | undefined | ((...parameters: never[]) => unknown)
    ? never
    : { [TKey in keyof TData]: PersistenceData<TData[TKey]> }

/**
 * Creates the initial data of a document.
 *
 * It does not accept a `TData` that JSON cannot keep: the compiler then reports
 * the `persistableData` property as missing.
 */
export type PersistenceInitial<TData> = (() => TData) &
  ([TData] extends [PersistenceData<TData>] ? unknown : { readonly persistableData: never })

/**
 * Checks that JSON keeps a value exactly as it is.
 *
 * It catches what types cannot, such as `NaN` or a class instance that only has
 * fields. Object properties set to `undefined` are accepted, because reading
 * them back as absent is equivalent.
 *
 * @param value - Value to check.
 * @param path - Name of the value in error messages.
 * @throws {@link Error} Naming the first part of the value that JSON would lose or change.
 */
export function assertPersistable(value: unknown, path = 'data'): void {
  inspect(value, path, new Set<object>())
}

function inspect(value: unknown, path: string, ancestors: Set<object>): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`${path} is not a finite number.`)
    }

    return
  }

  if (typeof value !== 'object') {
    throw new Error(`${path} is of type ${typeof value}, which JSON cannot keep.`)
  }

  if (ancestors.has(value)) {
    throw new Error(`${path} refers back to itself.`)
  }

  ancestors.add(value)
  if (Array.isArray(value)) {
    const items: readonly unknown[] = value
    // An index loop also visits holes, which JSON would turn into null.
    for (let index = 0; index < items.length; index += 1) {
      inspect(items[index], `${path}[${String(index)}]`, ancestors)
    }
  } else {
    const prototype: unknown = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error(`${path} is not a plain object or array.`)
    }

    if (Object.getOwnPropertySymbols(value).length > 0) {
      throw new Error(`${path} has symbol keys, which JSON drops.`)
    }

    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined) {
        inspect(entry, `${path}.${key}`, ancestors)
      }
    }
  }

  ancestors.delete(value)
}
