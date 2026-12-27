import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';
import { getAccessToken } from '@/lib/auth/token-store';
import { SupportChatStaffView } from './SupportChatStaffView';

vi.mock('@/lib/api/client', () => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/auth/token-store', () => ({ getAccessToken: vi.fn(() => 'synthetic-only') }));
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: vi.fn() }));
function auth(permissions: string[]) {
  vi.mocked(useAuth).mockReturnValue({ user: { userId: 'staff-1', permissions }, isRestoring: false } as unknown as ReturnType<typeof useAuth>);
}

it('does not request the queue without the staff read permission', () => {
  auth([]);
  render(<SupportChatStaffView />);
  expect(screen.getByText('دسترسی به صف پشتیبانی ندارید.')).toBeInTheDocument();
  expect(apiFetch).not.toHaveBeenCalled();
});

it('loads the selected thread and appends only a confirmed staff reply', async () => {
  auth(['customers.read', 'customers.manage']);
  const mock = vi.mocked(apiFetch);
  mock.mockResolvedValueOnce({ data: { threads: [{ id: 'queue-thread-123', latestAt: '' }] } } as never)
    .mockResolvedValueOnce({ data: { messages: [{ id: 'm1', sender: 'CUSTOMER', content: 'نمونه مشتری' }] } } as never)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ data: { message: { id: 'm2', sender: 'OPERATOR', content: 'پاسخ آزمایشی' } } } as never);
  render(<SupportChatStaffView />);
  fireEvent.click(await screen.findByRole('button', { name: /گفتگو.*read-123/ }));
  expect(await screen.findByText(/نمونه مشتری/)).toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox', { name: 'متن پاسخ' }), { target: { value: 'پاسخ آزمایشی' } });
  fireEvent.click(screen.getByRole('button', { name: 'ثبت پاسخ' }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('ثبت پاسخ تأیید نشد'));
  expect(screen.queryByText(/پشتیبانی:.*پاسخ آزمایشی/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'ثبت پاسخ' }));
  expect(await screen.findByText(/پاسخ آزمایشی/)).toBeInTheDocument();
  expect(mock.mock.calls[2][0]).toBe('/support-chat/admin/queue-thread-123/replies');
  expect(mock.mock.calls[2][1]?.body).toEqual(mock.mock.calls[3][1]?.body);
});

it('opens an exact opaque reference outside the recent queue without needing website reply permission', async () => {
  auth(['customers.read']);
  const mock = vi.mocked(apiFetch);
  mock.mockClear();
  const reference = '123e4567-e89b-42d3-a456-426614174000';
  mock.mockResolvedValueOnce({ data: { threads: [] } } as never)
    .mockResolvedValueOnce({ data: { messages: [{ id: 'm1', sender: 'CUSTOMER', content: 'نمونه گفتگو با شناسه' }] } } as never);
  render(<SupportChatStaffView />);
  await screen.findByText('درخواستی ثبت نشده است.');
  const input = screen.getByRole('textbox', { name: 'شناسهٔ گفتگو' });
  const button = screen.getByRole('button', { name: 'باز کردن گفتگو' });
  fireEvent.change(input, { target: { value: 'customer-123' } });
  expect(button).toBeDisabled();
  fireEvent.change(input, { target: { value: reference } });
  fireEvent.click(button);
  expect(await screen.findByText(/نمونه گفتگو با شناسه/)).toBeInTheDocument();
  expect(mock.mock.calls[1][0]).toBe('/support-chat/admin/' + reference);
  expect(screen.queryByRole('button', { name: 'ثبت پاسخ' })).toBeNull();
});

it('loads an image only through the authenticated staff thread route, and does not request bytes if its session token disappears', async () => {
  auth(['customers.read']);
  const mock = vi.mocked(apiFetch);
  mock.mockClear();
  mock.mockResolvedValueOnce({ data: { threads: [{ id: 'queue-thread-123', latestAt: '' }] } } as never)
    .mockResolvedValueOnce({ data: { messages: [
      { id: 'm1', sender: 'CUSTOMER', content: 'تصویر نخست', hasImage: true },
      { id: 'm2', sender: 'CUSTOMER', content: 'تصویر دوم', hasImage: true },
    ] } } as never)
    .mockResolvedValueOnce({ data: { mime: 'image/jpeg', imageBase64: 'YWJj' } } as never);
  const drawImage = vi.fn();
  const close = vi.fn();
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 20, height: 15, close }));
  try {
    render(<SupportChatStaffView />);
    fireEvent.click(await screen.findByRole('button', { name: /گفتگو.*read-123/ }));
    await screen.findByText(/تصویر نخست/);
    expect(mock).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'مشاهده تصویر خصوصی' })[0]);
    await screen.findByRole('img', { name: 'تصویر خصوصی گفتگو' });
    expect(mock.mock.calls[2]).toEqual(['/support-chat/admin/queue-thread-123/images/m1', { token: 'synthetic-only' }]);
    expect(drawImage).toHaveBeenCalledOnce();
    vi.mocked(getAccessToken).mockReturnValueOnce(null);
    fireEvent.click(screen.getByRole('button', { name: 'مشاهده تصویر خصوصی' }));
    expect(await screen.findByText('تصویر دریافت نشد. دوباره تلاش کنید.')).toBeVisible();
    expect(mock).toHaveBeenCalledTimes(3);
  } finally { vi.unstubAllGlobals(); context.mockRestore(); }
});
