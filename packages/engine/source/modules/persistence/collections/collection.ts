import { Destroyable } from '#/core/primitives/destroyable.js'

import { type PersistenceBackend } from '../backends/backend.js'
import { PersistenceDocument, type PersistenceDocumentOptions } from '../documents/document.js'

/** Configuration for a collection of persistence documents. */
export interface PersistenceCollectionOptions<TData> extends Omit<
  PersistenceDocumentOptions<TData>,
  'key'
> {
  /** Nonempty prefix of every key of the collection, without a leading or trailing slash. */
  readonly prefix: string
}

/**
 * Documents of one shape stored side by side, such as the slots of a game.
 *
 * Every document shares the version, initial value, migrations and validation
 * of the collection and is stored under `${prefix}/${id}`. The collection owns
 * the documents it creates.
 */
export class PersistenceCollection<TData> extends Destroyable {
  private readonly _backend: PersistenceBackend
  private readonly _options: Omit<PersistenceDocumentOptions<TData>, 'key'>
  private readonly _documents: Map<string, PersistenceDocument<TData>> = new Map<
    string,
    PersistenceDocument<TData>
  >()

  /** Prefix of every key of the collection. */
  public readonly prefix: string

  /**
   * @param backend - Backend that stores the documents. Its ownership stays with the caller.
   * @param options - Prefix and the options every document shares.
   * @throws {@link Error} If the prefix is empty or starts or ends with a slash.
   */
  public constructor(
    backend: PersistenceBackend,
    { prefix, ...options }: PersistenceCollectionOptions<TData>,
  ) {
    super()
    if (!prefix.trim() || prefix.startsWith('/') || prefix.endsWith('/')) {
      throw new Error(
        'A persistence collection prefix must not be empty or start or end with a slash.',
      )
    }

    this._backend = backend
    this._options = options
    this.prefix = prefix
  }

  /**
   * Gets the document of an identifier, creating it on first use.
   *
   * @param id - Nonempty identifier without slashes.
   * @returns The same document for the same identifier.
   * @throws {@link Error} If the identifier is invalid or the collection is destroyed.
   */
  public document(id: string): PersistenceDocument<TData> {
    this.throwIfDestroyed()
    if (!id.trim() || id.includes('/')) {
      throw new Error('A persistence document identifier must not be empty or contain slashes.')
    }

    let document = this._documents.get(id)
    if (document === undefined) {
      document = new PersistenceDocument(this._backend, {
        ...this._options,
        key: `${this.prefix}/${id}`,
      })
      this._documents.set(id, document)
    }

    return document
  }

  /**
   * Lists the identifiers that have a stored value.
   *
   * @param signal - Signal that cancels the operation.
   * @returns The identifiers in ascending order.
   * @throws {@link Error} If the collection is destroyed.
   */
  public async list(signal?: AbortSignal): Promise<readonly string[]> {
    this.throwIfDestroyed()
    const keys = await this._backend.keys(`${this.prefix}/`, signal)

    return keys.map((key) => key.slice(this.prefix.length + 1))
  }

  /**
   * Removes the stored value of an identifier and restores its initial data.
   *
   * @param id - Identifier to remove.
   * @param signal - Signal that cancels the operation.
   * @throws {@link Error} If the identifier is invalid or the collection is destroyed.
   */
  public delete(id: string, signal?: AbortSignal): Promise<void> {
    return this.document(id).delete(signal)
  }

  /** Settles once every operation of every document has finished, whether it failed or not. */
  public async flush(): Promise<void> {
    await Promise.all([...this._documents.values()].map((document) => document.flush()))
  }

  protected override onDestroy(): void {
    for (const document of this._documents.values()) {
      if (!document.destroyed) {
        document.destroy()
      }
    }

    this._documents.clear()
  }
}
