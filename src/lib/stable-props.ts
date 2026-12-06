import { useMemo, useState } from 'react';

import { useLatest } from './use-latest';

type AnyFunction = (...args: never[]) => unknown;

/**
 * The same object with every function field replaced by a wrapper that keeps one identity and
 * always calls the latest function. Parents rebuild callback objects on each render; passing them
 * through this lets a memoized child skip renders without ever calling a stale callback.
 */
export function useStableCallbacks<T extends object>(value: T): T {
  return { ...value, ...useCallbackWrappers(value) };
}

/**
 * For an object holding only callbacks: one object of stable wrappers, which keeps its identity
 * while the same callbacks are present. An absent (undefined) callback stays absent, so a consumer
 * can still check whether it is offered.
 */
export function useStableCallbackObject<T extends { [K in keyof T]?: AnyFunction }>(value: T): T {
  return useCallbackWrappers(value) as T;
}

/** One wrapper per key, kept for the component's life, so a key keeps its wrapper as others come and go. */
function createWrapperCache(latest: { readonly current: object }) {
  const wrappers = new Map<string, AnyFunction>();
  return (key: string) => {
    let wrapper = wrappers.get(key);
    if (!wrapper) {
      wrapper = ((...args: never[]) => (latest.current as Record<string, AnyFunction>)[key]?.(...args)) as AnyFunction;
      wrappers.set(key, wrapper);
    }
    return wrapper;
  };
}

function useCallbackWrappers(value: object): Record<string, AnyFunction> {
  const latest = useLatest(value);
  const [wrapperFor] = useState(() => createWrapperCache(latest));
  const keys = Object.keys(value).filter((key) => typeof (value as Record<string, unknown>)[key] === 'function').join('\0');
  return useMemo(() => {
    const result: Record<string, AnyFunction> = {};
    for (const key of keys ? keys.split('\0') : []) result[key] = wrapperFor(key);
    return result;
  }, [keys, wrapperFor]);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;
}

/**
 * Props equality for a memoized panel: top-level props match by identity, or, for plain objects
 * rebuilt each render (`selection`, `status`, ...), field by field. Functions must already be
 * stable (see useStableCallbacks).
 */
export function arePanelPropsEqual<T extends object>(previous: T, next: T) {
  const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
  for (const key of keys) {
    const a = (previous as Record<string, unknown>)[key];
    const b = (next as Record<string, unknown>)[key];
    if (Object.is(a, b)) continue;
    if (!isPlainObject(a) || !isPlainObject(b)) return false;
    const fields = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const field of fields) {
      if (!Object.is(a[field], b[field])) return false;
    }
  }
  return true;
}
