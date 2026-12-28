import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { NoteComparisonView } from './NoteComparisonView';

it('shows original text when it cannot read the patch, rather than claiming no changes', () => {
  render(<NoteComparisonView input={{ kind: 'patch', patch: 'invalid patch' }} beforeLabel="History" afterLabel="Saved" />);
  expect(screen.getByRole('status')).toHaveTextContent('Could not render');
  expect(screen.getByText('invalid patch')).toBeInTheDocument();
  expect(screen.queryByText('No changes.')).not.toBeInTheDocument();
});

it('shows the changed lines in one column, or side by side where there is room', () => {
  let resize: ResizeObserverCallback = () => {};
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { resize = callback; }
    observe() {}
    disconnect() {}
  });
  const setWidth = (width: number) => act(() => resize([{ contentRect: { width } } as ResizeObserverEntry], {} as ResizeObserver));
  try {
    render(<NoteComparisonView input={{ kind: 'text', before: 'Title\nOld\nGone', after: 'Title\nNew' }} beforeLabel="Before" afterLabel="After" />);
    const changes = screen.getByRole('region', { name: 'Before compared with After' });
    const shown = () => Array.from(changes.querySelectorAll('[data-comparison-line]'), (line) => Array.from(line.children, (cell) => cell.firstChild?.textContent ?? '').join(' ').trim());
    const unified = ['1  Title', '2 − Old', '3 − Gone', '2 + New'];
    expect(shown()).toEqual(unified);
    expect(screen.queryByRole('button', { name: 'Split view' })).not.toBeInTheDocument();

    setWidth(900);
    fireEvent.click(screen.getByRole('button', { name: 'Split view', pressed: false }));
    expect(shown()).toEqual(['1  Title', '1  Title', '2 − Old', '2 + New', '3 − Gone']);
    setWidth(500);
    expect(shown()).toEqual(unified);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('says so when nothing changed', () => {
  render(<NoteComparisonView input={{ kind: 'text', before: 'Same', after: 'Same' }} beforeLabel="Before" afterLabel="After" />);
  expect(screen.getByText('No changes.')).toBeInTheDocument();
});

it('limits oversized previews but copies the complete original text', async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  const patch = 'original line\n'.repeat(5_001);
  render(<NoteComparisonView input={{ kind: 'patch', patch }} beforeLabel="History" afterLabel="Saved" />);
  expect(screen.getByRole('status')).toHaveTextContent('exceeds');
  expect(screen.getByText(/Text preview is limited/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Copy full text' }));
  expect(writeText).toHaveBeenCalledWith(patch);
});

it('copies the intended side through native IPC when browser clipboard is denied', () => {
  const writeText = vi.fn(async () => {});
  const browserWrite = vi.fn(async () => { throw new Error('Clipboard permission denied'); });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: browserWrite } });
  window.hackdeskAPI = { app: { writeClipboardText: writeText } } as unknown as NonNullable<typeof window.hackdeskAPI>;
  try {
    render(<NoteComparisonView input={{ kind: 'text', before: 'Saved body', after: 'Draft body' }} beforeLabel="On disk" afterLabel="Your draft" />);
    fireEvent.click(screen.getByRole('button', { name: 'Plain text' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy On disk' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy Your draft' }));
    expect(writeText.mock.calls).toEqual([['Saved body'], ['Draft body']]);
    expect(browserWrite).not.toHaveBeenCalled();
  } finally {
    delete window.hackdeskAPI;
  }
});
