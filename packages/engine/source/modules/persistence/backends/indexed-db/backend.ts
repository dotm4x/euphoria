import { PersistenceBackend } from '../backend.js'

const storeName = 'records'

/** Configuration for the IndexedDB backend. */
export interface IndexedDbPersistenceBackendOptions {
  /** Nonempty name of the database that holds the records. */
  readonly name: string
  /** Factory to open the database with; by default the one of the browser. */
  readonly factory?: IDBFactory
}

/**
 * Stores records in an IndexedDB database.
 *
 * The database opens on the first operation and stays open until the backend is
 * destroyed. Every write is one transaction, so a write that fails or is
 * aborted leaves the previous value in place. Values are stored as text.
 */
export class IndexedDbPersistenceBackend extends PersistenceBackend {
  private readonly _name: string
  private readonly _factory: IDBFactory | undefined
  private _database: Promise<IDBDatabase> | undefined

  /**
   * @param options - Database name and, optionally, the factory to open it with.
   * @throws {@link Error} If the name is empty.
   */
  public constructor({ name, factory }: IndexedDbPersistenceBackendOptions) {
    super('indexed-db')
    if (!name.trim()) {
      throw new Error('An IndexedDB database name must not be empty.')
    }

    this._name = name
    this._factory = factory
  }

  /** Name of the database. */
  public get name(): string {
    return this._name
  }

  /** @inheritDoc */
  public async get(key: string, signal?: AbortSignal): Promise<string | undefined> {
    const value: unknown = await this.transact('readonly', signal, (store) => store.get(key))

    return typeof value === 'string' ? value : undefined
  }

  /** @inheritDoc */
  public async set(key: string, value: string, signal?: AbortSignal): Promise<void> {
    await this.transact('readwrite', signal, (store) => store.put(value, key))
  }

  /** @inheritDoc */
  public async delete(key: string, signal?: AbortSignal): Promise<void> {
    await this.transact('readwrite', signal, (store) => store.delete(key))
  }

  /** @inheritDoc */
  public async keys(prefix = '', signal?: AbortSignal): Promise<readonly string[]> {
    const keys = await this.transact('readonly', signal, (store) => store.getAllKeys())

    // IndexedDB returns keys in ascending order already.
    return keys.filter((key): key is string => typeof key === 'string' && key.startsWith(prefix))
  }

  protected override onDestroy(): void {
    const database = this._database
    this._database = undefined
    database?.then(
      (opened) => {
        opened.close()
      },
      () => undefined,
    )
  }

  private open(): Promise<IDBDatabase> {
    if (this._database !== undefined) {
      return this._database
    }

    // Servers have no `indexedDB` global, even though its type always declares one.
    const factory: IDBFactory | undefined =
      this._factory ?? ('indexedDB' in globalThis ? globalThis.indexedDB : undefined)
    const opening = new Promise<IDBDatabase>((resolve, reject) => {
      if (factory === undefined) {
        reject(new Error('IndexedDB is not available in this environment.'))

        return
      }

      const request = factory.open(this._name, 1)
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(storeName)) {
          request.result.createObjectStore(storeName)
        }
      }

      request.onsuccess = () => {
        const database = request.result
        // Another tab upgrading the database needs this connection closed.
        database.onversionchange = () => {
          database.close()
          if (this._database === opening) {
            this._database = undefined
          }
        }

        resolve(database)
      }

      request.onerror = () => {
        reject(request.error ?? new Error(`Could not open the database '${this._name}'.`))
      }
    })
    opening.catch(() => {
      // A failed opening is retried by the next operation.
      if (this._database === opening) {
        this._database = undefined
      }
    })
    this._database = opening

    return opening
  }

  private async transact<TResult>(
    mode: IDBTransactionMode,
    signal: AbortSignal | undefined,
    operation: (store: IDBObjectStore) => IDBRequest<TResult>,
  ): Promise<TResult> {
    this.throwIfDestroyed()
    signal?.throwIfAborted()
    const database = await this.open()
    signal?.throwIfAborted()

    return new Promise<TResult>((resolve, reject) => {
      const transaction = database.transaction(storeName, mode)
      const request = operation(transaction.objectStore(storeName))
      const abort = (): void => {
        reject(signal?.reason instanceof Error ? signal.reason : new Error('Operation aborted.'))
        try {
          transaction.abort()
        } catch {
          // The transaction already finished; there is nothing left to roll back.
        }
      }

      const finish = (settle: () => void): void => {
        signal?.removeEventListener('abort', abort)
        settle()
      }

      signal?.addEventListener('abort', abort, { once: true })
      // A write is durable only once its transaction completes; a read is ready earlier.
      if (mode === 'readonly') {
        request.onsuccess = () => {
          finish(() => {
            resolve(request.result)
          })
        }
      } else {
        transaction.oncomplete = () => {
          finish(() => {
            resolve(request.result)
          })
        }
      }

      transaction.onabort = () => {
        finish(() => {
          reject(transaction.error ?? new Error('The transaction was aborted.'))
        })
      }

      transaction.onerror = () => {
        finish(() => {
          reject(transaction.error ?? new Error('The transaction failed.'))
        })
      }
    })
  }
}
