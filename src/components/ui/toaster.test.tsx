import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { toast, Toaster } from './toast';

afterEach(() => {
  act(() => {
    toast.dismiss();
  });
});

describe('Toaster', () => {
  it('places toast notifications in the bottom right corner, above the status line', () => {
    render(<Toaster />);

    expect(screen.getByLabelText('Notifications')).toHaveClass(
      'right-4',
      'bottom-[calc(env(safe-area-inset-bottom)+3rem)]',
      'z-[70]',
    );
  });

  it('renders toast content as a polite status notification', async () => {
    render(<Toaster />);

    act(() => {
      toast.success('Note exported.', { description: '/tmp/note.md' });
    });

    expect(await screen.findByText('Note exported.')).toBeInTheDocument();
    expect(screen.getByText('/tmp/note.md')).toBeInTheDocument();

    const notification = screen.getByText('Note exported.').closest('[role="status"]');
    expect(notification).toHaveAttribute('aria-live', 'polite');
    expect(notification).toHaveAttribute('aria-atomic', 'true');
    expect(notification).toHaveClass('items-center');
    expect(notification).toHaveClass('border-state-success-border');
  });

  it('says what went wrong, not which call it was', async () => {
    render(<Toaster />);
    act(() => {
      toast.error("Error invoking remote method 'providers:call': Error: The note is gone.");
    });
    expect(await screen.findByText('The note is gone.')).toBeInTheDocument();
  });

  it('keeps error toasts visible and readable without relying on color alone', async () => {
    render(<Toaster />);

    act(() => {
      toast.error('Failed to export note.', { description: 'Permission denied.' });
    });

    expect(await screen.findByText('Failed to export note.')).toBeInTheDocument();
    expect(screen.getByText('Permission denied.')).toBeInTheDocument();

    const notification = screen.getByText('Failed to export note.').closest('[role="status"]');
    expect(notification).toHaveClass('border-state-danger-border');
    expect(notification?.querySelector('svg')).toBeInTheDocument();
  });

  it('renders an accessible action and close control', async () => {
    const onAction = vi.fn();
    render(<Toaster />);

    act(() => {
      toast.info('Update available.', {
        action: {
          label: 'Install',
          onClick: onAction,
        },
      });
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Install' }));
    expect(onAction).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Close notification' }));
    await waitFor(() => {
      expect(screen.queryByText('Update available.')).not.toBeInTheDocument();
    });
  });
});
