import { useInsertionEffect, useRef } from 'react';

/**
 * A ref to the latest value, for callbacks and effects that must keep one identity (or not run
 * again) when it changes. It updates as the render commits, before any layout effect, so handlers
 * and effects never read an older value. Render code must not read it.
 */
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  useInsertionEffect(() => {
    ref.current = value;
  });
  return ref;
}
