import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useStableCallbacks } from './stable-props';

describe('useStableCallbacks', () => {
  it('keeps each wrapper across renders and calls the latest callback', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { result, rerender } = renderHook(({ onSave }) => useStableCallbacks({ label: 'A', onSave }), { initialProps: { onSave: first } });
    const wrapper = result.current.onSave;

    rerender({ onSave: second });
    expect(result.current.onSave).toBe(wrapper);
    result.current.onSave();
    expect(second).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
  });

  it('keeps a wrapper while other callbacks come and go', () => {
    const { result, rerender } = renderHook(
      ({ onClose }: { onClose?: () => void }) => useStableCallbacks({ onSave: () => {}, onClose }),
      { initialProps: {} },
    );
    const onSave = result.current.onSave;

    rerender({ onClose: () => {} });
    expect(result.current.onSave).toBe(onSave);
    expect(typeof result.current.onClose).toBe('function');
    rerender({});
    expect(result.current.onSave).toBe(onSave);
    expect(result.current.onClose).toBeUndefined();
  });
});
