import { type Identifiable } from '#/core/interfaces/identifiable.js'
import { Destroyable } from '#/core/primitives/destroyable.js'

/**
 * Stores text under string keys.
 *
 * A backend is the only part of the persistence module that touches a storage
 * device. Writes are atomic: after `set` settles, or fails, a key holds either
 * its previous value or the new one, never a partial write. Keys are listed in
 * ascending order. Every operation rejects when its signal is aborted or the
 * backend is destroyed.
 */
export abstract class PersistenceBackend extends Destroyable implements Identifiable<string> {
  /** Identifier of the backend, used in diagnostics. */
  public readonly identifier: string

  /**
   * @param identifier - The nonempty backend identifier.
   * @throws {@link Error} If the identifier is empty.
   */
  protected constructor(identifier: string) {
    super()
    if (!identifier.trim()) {
      throw new Error('A persistence backend identifier must not be empty.')
    }

    this.identifier = identifier
  }

  /**
   * Reads the value stored under a key.
   *
   * @param key - Key to read.
   * @param signal - Signal that cancels the operation.
   * @returns The stored text, or undefined when the key is absent.
   */
  public abstract get(key: string, signal?: AbortSignal): Promise<string | undefined>

  /**
   * Stores a value under a key, replacing any previous value atomically.
   *
   * @param key - Key to write.
   * @param value - Text to store.
   * @param signal - Signal that cancels the operation.
   */
  public abstract set(key: string, value: string, signal?: AbortSignal): Promise<void>

  /**
   * Removes a key. Removing an absent key succeeds.
   *
   * @param key - Key to remove.
   * @param signal - Signal that cancels the operation.
   */
  public abstract delete(key: string, signal?: AbortSignal): Promise<void>

  /**
   * Lists the stored keys that start with a prefix.
   *
   * @param prefix - Prefix the keys must start with; defaults to every key.
   * @param signal - Signal that cancels the operation.
   * @returns The matching keys in ascending order.
   */
  public abstract keys(prefix?: string, signal?: AbortSignal): Promise<readonly string[]>
}
