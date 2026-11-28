import { type ReadOnlyStore, Store } from '#/core/events/store.js'
import { Destroyable } from '#/core/primitives/destroyable.js'

import { type PersistenceBackend } from '../backends/backend.js'

import { assertPersistable, type PersistenceInitial } from './data.js'
import { type PersistenceMigration } from './migration.js'
import { conformToShape } from './shape.js'

/** What a document is doing with its backend. */
export enum PersistenceState {
  /** No operation is running. */
  idle = 'idle',
  /** The document is reading its stored value. */
  loading = 'loading',
  /** The document is writing its value. */
  saving = 'saving',
}

/** Configuration for a persistence document. */
export interface PersistenceDocumentOptions<TData> {
  /** Nonempty key the document is stored under. */
  readonly key: string
  /** Current version of the data, an integer of at least `1`. */
  readonly version: number
  /**
   * Creates the value used when nothing is stored. Without a validator it is
   * also the example stored data is checked and completed against, as
   * {@link conformToShape} describes. It only accepts data JSON can keep.
   */
  readonly initial: PersistenceInitial<TData>
  /**
   * Upgrades for older stored versions. Their `from` versions must be unique,
   * consecutive and end at `version - 1`.
   */
  readonly migrations?: readonly PersistenceMigration[]
  /**
   * Replaces the automatic check, for rules an example cannot express, such as
   * ranges, unions or the items of an array that starts empty. It runs after
   * migrations when loading and before writing when saving.
   */
  readonly validate?: (data: unknown) => data is TData
}

interface Envelope {
  readonly version: number
  readonly data: unknown
}

/**
 * A versioned JSON value kept in a backend.
 *
 * {@link data} is the live state the game reads and writes; {@link load} and
 * {@link save} move it to and from storage. The stored text is
 * `{ "version": n, "data": … }`, so older values can be migrated on load.
 *
 * Operations on one document run one at a time, in order. Saves requested
 * while another operation runs are merged into one that writes the latest
 * value. Once a load finds a value saved by a newer version of the game,
 * {@link save} rejects until {@link delete} discards it. Data that JSON cannot
 * keep, or that fails the check, is never written. The check compares the data
 * with the shape of the initial value unless a validator replaces it.
 *
 * Failures reject the returned promise and are also published in {@link error},
 * so a lost save cannot go unnoticed.
 */
export class PersistenceDocument<TData> extends Destroyable {
  private readonly _backend: PersistenceBackend
  private readonly _initial: () => TData
  private readonly _migrations: ReadonlyMap<number, PersistenceMigration>
  private readonly _validate: ((data: unknown) => data is TData) | undefined
  private readonly _state: Store<PersistenceState> = new Store<PersistenceState>(
    PersistenceState.idle,
  )

  private readonly _error: Store<Error | undefined> = new Store<Error | undefined>(undefined)
  private _tail: Promise<void> = Promise.resolve()
  private _queuedSave: Promise<void> | undefined
  private _newer: number | undefined

  /** Key the document is stored under. */
  public readonly key: string

  /** Current version of the data. */
  public readonly version: number

  /** Live data. Assigning it does not save it. */
  public readonly data: Store<TData>

  /** What the document is doing with its backend. */
  public readonly state: ReadOnlyStore<PersistenceState> = this._state

  /** Last failure of an operation, cleared when the next one succeeds. */
  public readonly error: ReadOnlyStore<Error | undefined> = this._error

  /**
   * @param backend - Backend that stores the document. Its ownership stays with the caller.
   * @param options - Key, version, initial value, migrations and validation.
   * @throws {@link Error} If the key is empty or the migrations are not a consecutive chain.
   * @throws {@link RangeError} If the version is not a positive integer.
   */
  public constructor(
    backend: PersistenceBackend,
    { key, version, initial, migrations = [], validate }: PersistenceDocumentOptions<TData>,
  ) {
    super()
    if (!key.trim()) {
      throw new Error('A persistence document key must not be empty.')
    }

    if (!Number.isInteger(version) || version < 1) {
      throw new RangeError('A persistence document version must be a positive integer.')
    }

    this._backend = backend
    this._initial = initial
    this._migrations = chainOf(key, version, migrations)
    this._validate = validate
    this.key = key
    this.version = version
    this.data = new Store(initial())
  }

  /**
   * Replaces {@link data} with the stored value, migrated to the current version.
   *
   * Nothing is written back; the migrated value is stored by the next save. When
   * nothing is stored, {@link data} is left as it is.
   *
   * @param signal - Signal that cancels the operation.
   * @returns Whether a value was stored.
   * @throws {@link Error} If the document is destroyed.
   */
  public load(signal?: AbortSignal): Promise<boolean> {
    this.throwIfDestroyed()

    return this.enqueue(() =>
      this.run(PersistenceState.loading, async () => {
        const text = await this._backend.get(this.key, signal)
        if (text === undefined) {
          return false
        }

        this.data.value = this.decode(text)

        return true
      }),
    )
  }

  /**
   * Writes the current {@link data}.
   *
   * Saves that wait behind another operation share one write, which uses the
   * signal of the first of them.
   *
   * @param signal - Signal that cancels the operation.
   * @throws {@link Error} If the document is destroyed.
   */
  public save(signal?: AbortSignal): Promise<void> {
    this.throwIfDestroyed()
    if (this._queuedSave !== undefined) {
      return this._queuedSave
    }

    const save = this.enqueue(() => {
      this._queuedSave = undefined

      return this.run(PersistenceState.saving, async () => {
        if (this._newer !== undefined) {
          throw new Error(
            `Document '${this.key}' was saved by version ${String(this._newer)}, newer than ` +
              `version ${String(this.version)}; delete it to overwrite it.`,
          )
        }

        await this._backend.set(this.key, this.encode(this.data.value), signal)
      })
    })
    this._queuedSave = save

    return save
  }

  /**
   * Removes the stored value and restores the initial {@link data}.
   *
   * It also lifts the protection of a value saved by a newer version.
   *
   * @param signal - Signal that cancels the operation.
   * @throws {@link Error} If the document is destroyed.
   */
  public delete(signal?: AbortSignal): Promise<void> {
    this.throwIfDestroyed()

    return this.enqueue(() =>
      this.run(PersistenceState.saving, async () => {
        await this._backend.delete(this.key, signal)
        this._newer = undefined
        this.data.value = this._initial()
      }),
    )
  }

  /** Settles once every operation requested so far has finished, whether it failed or not. */
  public flush(): Promise<void> {
    return this._tail
  }

  protected override onDestroy(): void {
    for (const store of [this._state, this._error, this.data] as const) {
      if (!store.destroyed) {
        store.destroy()
      }
    }
  }

  private enqueue<TResult>(operation: () => Promise<TResult>): Promise<TResult> {
    const result = this._tail.then(operation)
    this._tail = result.then(ignore, ignore)

    return result
  }

  private async run<TResult>(
    state: PersistenceState,
    operation: () => Promise<TResult>,
  ): Promise<TResult> {
    this.throwIfDestroyed()
    this.publishState(state)
    try {
      const result = await operation()
      this.publishError(undefined)

      return result
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error))
      this.publishError(failure)
      throw failure
    } finally {
      this.publishState(PersistenceState.idle)
    }
  }

  private publishState(state: PersistenceState): void {
    if (!this._state.destroyed) {
      this._state.value = state
    }
  }

  private publishError(error: Error | undefined): void {
    if (!this._error.destroyed) {
      this._error.value = error
    }
  }

  private encode(data: TData): string {
    try {
      assertPersistable(data)
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause)
      throw new Error(`Document '${this.key}' cannot be saved: ${reason}`, { cause })
    }

    // Checking what a load would read guarantees that the saved value loads.
    const text = JSON.stringify(data)
    try {
      this.check(JSON.parse(text))
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause)
      throw new Error(`Document '${this.key}' cannot be saved: ${reason}`, { cause })
    }

    return `{"version":${String(this.version)},"data":${text}}`
  }

  private check(data: unknown): TData {
    if (this._validate === undefined) {
      // The shape of the initial value is the only description of TData at runtime.
      return conformToShape(this._initial(), data) as TData
    }

    if (!this._validate(data)) {
      throw new Error('it failed validation.')
    }

    return data
  }

  private decode(text: string): TData {
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch (cause) {
      throw new Error(`Document '${this.key}' is not valid JSON.`, { cause })
    }

    if (!isEnvelope(parsed)) {
      throw new Error(`Document '${this.key}' does not have a version and data.`)
    }

    if (parsed.version > this.version) {
      this._newer = parsed.version
      throw new Error(
        `Document '${this.key}' was saved by version ${String(parsed.version)}, newer than ` +
          `version ${String(this.version)}.`,
      )
    }

    let data = parsed.data
    for (let version = parsed.version; version < this.version; version += 1) {
      const migration = this._migrations.get(version)
      if (migration === undefined) {
        throw new Error(`Document '${this.key}' has no migration from version ${String(version)}.`)
      }

      data = migration.migrate(data)
    }

    try {
      return this.check(data)
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause)
      throw new Error(`Document '${this.key}' cannot be loaded: ${reason}`, { cause })
    }
  }
}

function chainOf(
  key: string,
  version: number,
  migrations: readonly PersistenceMigration[],
): ReadonlyMap<number, PersistenceMigration> {
  const chain = new Map<number, PersistenceMigration>()
  for (const migration of migrations) {
    if (chain.has(migration.from)) {
      throw new Error(
        `Document '${key}' declares two migrations from version ${String(migration.from)}.`,
      )
    }

    chain.set(migration.from, migration)
  }

  const versions = [...chain.keys()].sort((left, right) => left - right)
  const consecutive = versions.every(
    (from, index) => index === 0 || from === (versions[index - 1] ?? from) + 1,
  )
  if (versions.length > 0 && (!consecutive || versions.at(-1) !== version - 1)) {
    throw new Error(
      `Document '${key}' migrations must be consecutive and end at version ${String(version - 1)}.`,
    )
  }

  return chain
}

function isEnvelope(value: unknown): value is Envelope {
  return (
    typeof value === 'object' &&
    value !== null &&
    'version' in value &&
    'data' in value &&
    typeof value.version === 'number' &&
    Number.isInteger(value.version) &&
    value.version >= 1
  )
}

function ignore(): void {
  // A failed operation has already reached its caller; the queue only needs to move on.
}
