/**
 * Checks that a value has the shape of a template and completes it.
 *
 * - Strings, numbers and booleans must keep the type of the template.
 * - Objects must have matching properties. A missing one takes the value of the
 *   template, and properties the template does not have are kept.
 * - Array items must match one of the template items, without being completed.
 * - `null`, an empty object and an empty array say nothing about their contents,
 *   so `null` accepts any value, `{}` any object and `[]` any array.
 *
 * @param template - Example of the expected data. Parts of it may be returned,
 * so pass a value that is not shared.
 * @param value - Value to check, as read from JSON.
 * @param path - Name of the value in error messages.
 * @returns The value with its missing properties filled.
 * @throws {@link Error} Naming the first part of the value with another shape.
 */
export function conformToShape(template: unknown, value: unknown, path = 'data'): unknown {
  return conform(template, value, path, true)
}

function conform(template: unknown, value: unknown, path: string, fill: boolean): unknown {
  if (template === null || template === undefined) {
    return value
  }

  if (Array.isArray(template)) {
    return conformItems(template, value, path)
  }

  if (typeof template === 'object') {
    return conformProperties(template, value, path, fill)
  }

  if (typeof value !== typeof template) {
    throw new Error(`${path} should be a ${typeof template}.`)
  }

  return value
}

function conformItems(templates: readonly unknown[], value: unknown, path: string): unknown {
  if (!Array.isArray(value)) {
    throw new Error(`${path} should be an array.`)
  }

  const items: readonly unknown[] = value
  if (templates.length > 0) {
    for (const [index, item] of items.entries()) {
      if (!templates.some((template) => matches(template, item))) {
        throw new Error(`${path}[${String(index)}] does not match any item of the initial value.`)
      }
    }
  }

  return items
}

function conformProperties(template: object, value: unknown, path: string, fill: boolean): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${path} should be an object.`)
  }

  const properties = new Map<string, unknown>(Object.entries(value))
  for (const [key, expected] of Object.entries(template)) {
    if (properties.has(key)) {
      properties.set(key, conform(expected, properties.get(key), `${path}.${key}`, fill))
    } else if (expected !== undefined) {
      if (!fill) {
        throw new Error(`${path}.${key} is missing.`)
      }

      properties.set(key, expected)
    }
  }

  return Object.fromEntries(properties)
}

function matches(template: unknown, value: unknown): boolean {
  try {
    conform(template, value, 'item', false)

    return true
  } catch {
    return false
  }
}
