import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SmsActionsPanel } from './SmsActionsPanel';

describe('controlled account check and test send', () => {
  it('allows a credit check but blocks test send when local prerequisites fail', () => {
    const check = vi.fn(), send = vi.fn();
    render(<SmsActionsPanel busy={null} lastOutcome={null} lastValidation={null} onValidate={check} onTestSend={send} testReady={false} />);
    expect(screen.getByText(/استعلام اعتبار حساب ارائه‌دهنده/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'ارسال پیام آزمایشی' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'بررسی پیکربندی' }));
    expect(check).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
  });

  it('requires confirmation, blocks a stale approval and hides provider message identifiers', () => {
    const props = { busy: null, lastValidation: null, lastOutcome: null, onValidate: vi.fn(), onTestSend: vi.fn() } as const;
    const { rerender } = render(<SmsActionsPanel {...props} testReady />);
    fireEvent.click(screen.getByRole('button', { name: 'ارسال پیام آزمایشی' }));
    expect(props.onTestSend).not.toHaveBeenCalled();
    rerender(<SmsActionsPanel {...props} testReady={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'ارسال آزمایشی' }));
    expect(props.onTestSend).not.toHaveBeenCalled();
    rerender(<SmsActionsPanel {...props} testReady lastOutcome={{ status: 'accepted', messageId: '999888777' } as never} />);
    expect(screen.queryByText(/999888777/)).not.toBeInTheDocument();
  });
});
