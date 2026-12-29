import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { Settings } from './Settings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Settings', () => {
  it('offers the five styles and reports the one picked', () => {
    const onChange = vi.fn();
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => {
      root.render(<Settings mapStyle="liberty" onMapStyleChange={onChange} onClose={() => {}} />);
    });

    const select = container.querySelector('select')!;
    expect(select.value).toBe('liberty');
    expect([...select.options].map((option) => option.value)).toEqual([
      'liberty',
      'bright',
      'positron',
      'dark',
      'fiord',
    ]);

    act(() => {
      select.value = 'fiord';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledWith('fiord');

    act(() => root.unmount());
  });
});
