/**
 * Upgrades stored data by one version.
 *
 * Migrations receive the data exactly as it was stored, so they validate what
 * they read. They must be pure: loading runs them again every time.
 */
export interface PersistenceMigration {
  /** Version of the data the migration reads. */
  readonly from: number
  /** Produces the data of version `from + 1`. */
  readonly migrate: (data: unknown) => unknown
}
