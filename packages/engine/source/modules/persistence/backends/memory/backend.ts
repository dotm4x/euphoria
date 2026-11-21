import { PersistenceBackend } from '../backend.js'

/**
 * A backend that keeps everything in memory.
 *
 * It lets a test run the engine headless and assert what a game stored, and it
 * lets a server step a game that has no storage device. Operations are
 * asynchronous like those of a real device, so code that works here works
 * against the others.
 */
export class MemoryPersistenceBackend extends PersistenceBackend {
  private readonly _entries: Map<string, string>

  /**
   * @param entries - Initial key and value pairs.
   */
  public constructor(entries: Iterable<readonly [string, string]> = []) {
    super('memory')
    this._entries = new Map(entries)
  }

  /** Copy of the stored key and value pairs. */
  public get entries(): ReadonlyMap<string, string> {
    return new Map(this._entries)
  }

  /** @inheritDoc */
  public get(key: string, signal?: AbortSignal): Promise<string | undefined> {
    return this.run(signal, () => this._entries.get(key))
  }

  /** @inheritDoc */
  public set(key: string, value: string, signal?: AbortSignal): Promise<void> {
    return this.run(signal, () => {
      this._entries.set(key, value)
    })
  }

  /** @inheritDoc */
  public delete(key: string, signal?: AbortSignal): Promise<void> {
    return this.run(signal, () => {
      this._entries.delete(key)
    })
  }

  /** @inheritDoc */
  public keys(prefix = '', signal?: AbortSignal): Promise<readonly string[]> {
    return this.run(signal, () =>
      [...this._entries.keys()].filter((key) => key.startsWith(prefix)).sort(),
    )
  }

  protected override onDestroy(): void {
    this._entries.clear()
  }

  private run<TResult>(
    signal: AbortSignal | undefined,
    operation: () => TResult,
  ): Promise<TResult> {
    try {
      this.throwIfDestroyed()
      signal?.throwIfAborted()

      return Promise.resolve(operation())
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)))
    }
  }
}
