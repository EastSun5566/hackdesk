import { expect } from '@playwright/test';

/**
 * Asserts that a value stays as expected for a while. For checks that something does not happen,
 * which have no event to wait for. It reads the value repeatedly, so a brief change in between fails
 * too, where a single read after a pause would miss it.
 */
export async function expectStays<T>(read: () => Promise<T> | T, expected: T, durationMs: number, message?: string) {
  const end = Date.now() + durationMs;
  for (;;) {
    const actual: unknown = await read();
    expect(actual, message).toEqual(expected);
    if (Date.now() >= end) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}
