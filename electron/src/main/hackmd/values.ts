/** Reads what HackMD answers, which can miss a field or have another type. */

export function asString(value: unknown, fallback = '') {
  return typeof value === 'string' && value.trim() ? value : fallback;
}

export function asNullableString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : null;
}

export function asBoolean(value: unknown, fallback = false) {
  return typeof value === 'boolean' ? value : fallback;
}

export function toMillis(value: unknown): number | null {
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? toMillis(parsed) : null;
  }

  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }

  return value < 10_000_000_000 ? Math.round(value * 1000) : Math.round(value);
}

/** Like `toMillis`, but also reads ISO-8601 strings such as version `created_at`. */
export function parseTimestamp(value: unknown): number | null {
  const millis = toMillis(value);
  if (millis !== null || typeof value !== 'string') {
    return millis;
  }

  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function getJsonArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
