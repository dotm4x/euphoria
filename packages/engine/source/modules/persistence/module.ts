import { Module, type ModuleDependency, ModuleState } from '#/core/module.js'
import { type DestroyableLifecycle } from '#/core/primitives/destroyable.js'

import { type PersistenceBackend } from './backends/backend.js'
import {
  PersistenceCollection,
  type PersistenceCollectionOptions,
} from './collections/collection.js'
import { PersistenceDocument, type PersistenceDocumentOptions } from './documents/document.js'

/** Configuration for the persistence module. */
export interface PersistenceModuleOptions {
  /** Backend whose ownership transfers to the module. */
  readonly backend: PersistenceBackend
  /** Required and optional module dependencies. */
  readonly dependencies?: Iterable<ModuleDependency>
}

interface Stored extends DestroyableLifecycle {
  flush(): Promise<void>
}

/**
 * Keeps the saves and settings of a game in a storage backend.
 *
 * The module hands out versioned documents, and collections of them for save
 * slots. It owns the backend and everything it creates, and the game keeps
 * working with plain data: the module never knows whether it is writing to
 * IndexedDB, to memory or to a future native store.
 */
export class PersistenceModule extends Module {
  private readonly _documents: Map<string, Stored> = new Map<string, Stored>()
  private readonly _collections: Map<string, Stored> = new Map<string, Stored>()

  /** Backend owned by the module. */
  public readonly backend: PersistenceBackend

  /**
   * @param options - Backend and module dependencies.
   */
  public constructor({ backend, dependencies = [] }: PersistenceModuleOptions) {
    super({ identifier: 'org.js.euphoria.PersistenceModule', dependencies })
    this.backend = backend
  }

  /**
   * Creates a document owned by the module.
   *
   * @param options - Key, version, initial value, migrations and validation.
   * @returns The document, which the module destroys with itself.
   * @throws {@link Error} If the key is invalid, already used, or inside a collection.
   */
  public document<TData>(options: PersistenceDocumentOptions<TData>): PersistenceDocument<TData> {
    this.throwIfDestroyed()
    const document = new PersistenceDocument(this.backend, options)
    if (this._documents.has(options.key)) {
      throw new Error(`Persistence key '${options.key}' is already used.`)
    }

    for (const prefix of this._collections.keys()) {
      if (options.key.startsWith(`${prefix}/`)) {
        throw new Error(`Persistence key '${options.key}' is inside the collection '${prefix}'.`)
      }
    }

    this._documents.set(options.key, document)

    return document
  }

  /**
   * Creates a collection of documents owned by the module.
   *
   * @param options - Prefix and the options every document shares.
   * @returns The collection, which the module destroys with itself.
   * @throws {@link Error} If the prefix is invalid or overlaps a document or collection.
   */
  public collection<TData>(
    options: PersistenceCollectionOptions<TData>,
  ): PersistenceCollection<TData> {
    this.throwIfDestroyed()
    const collection = new PersistenceCollection(this.backend, options)
    const { prefix } = options
    for (const other of this._collections.keys()) {
      if (other === prefix || other.startsWith(`${prefix}/`) || prefix.startsWith(`${other}/`)) {
        throw new Error(`Persistence collection '${prefix}' overlaps the collection '${other}'.`)
      }
    }

    for (const key of this._documents.keys()) {
      if (key.startsWith(`${prefix}/`)) {
        throw new Error(`Persistence collection '${prefix}' overlaps the document '${key}'.`)
      }
    }

    this._collections.set(prefix, collection)

    return collection
  }

  /**
   * Waits for every save, load and delete requested so far.
   *
   * It settles whether those operations failed or not; their own promises and
   * the `error` of each document report the failures.
   *
   * @throws {@link Error} If the module is destroyed.
   */
  public async flush(): Promise<void> {
    this.throwIfDestroyed()
    await Promise.all(
      [...this._documents.values(), ...this._collections.values()].map((stored) => stored.flush()),
    )
  }

  protected override onDestroy(): void {
    if (!this.state.destroyed && this.state.value !== ModuleState.idle) {
      throw new Error(`Module '${this.identifier}' cannot be destroyed while not idle.`)
    }

    for (const stored of [...this._documents.values(), ...this._collections.values()]) {
      if (!stored.destroyed) {
        stored.destroy()
      }
    }

    this._documents.clear()
    this._collections.clear()
    if (!this.backend.destroyed) {
      this.backend.destroy()
    }

    super.onDestroy()
  }
}
