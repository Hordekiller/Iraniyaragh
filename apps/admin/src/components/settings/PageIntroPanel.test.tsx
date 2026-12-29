import { ApiClientError } from '@/lib/api/client';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import PublicContentRoute from '../../app/(dashboard)/settings/public-content/page';
import { PAGE_INTROS } from '@iranyaragh/contracts';

const auth = vi.hoisted(() => ({ user: { userId: 'operator', permissions: ['settings.manage'] }, isRestoring: false }));
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => auth }));
const request = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ apiFetch: request, ApiClientError: class extends Error {} }));
vi.mock('@/lib/auth/token-store', () => ({ getAccessToken: () => null }));

it('previews locally, saves separately and requires explicit confirmation on the saved revision', async () => {
  const text = 'مراحل پرداخت را بخوانید.';
  const data = { version: 3, published: null, draft: null, history: [] };
  request.mockResolvedValueOnce({ data }).mockResolvedValueOnce({ data: { version: 4 } })
    .mockResolvedValueOnce({ data: { ...data, version: 4, draft: text } })
    .mockResolvedValueOnce({ data: { version: 5 } })
    .mockResolvedValueOnce({ data: { ...data, version: 5, draft: text, published: text,
      history: [{ version: 2, published: 'نسخه پیشین', createdAt: '2026-12-15T00:00:00Z' }] } });
  render(<PublicContentRoute />);
  expect(request).not.toHaveBeenCalled();
  fireEvent.mouseDown(screen.getByRole('combobox'));
  fireEvent.click(await screen.findByRole('option', { name: 'راهنمای پرداخت' }));
  const field = await screen.findByRole('textbox');
  expect(field).toHaveValue(PAGE_INTROS['help-payment']);
  fireEvent.change(field, { target: { value: text } });
  expect(screen.getByText('انتشار پیش‌نویس')).toBeDisabled();
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('ذخیرهٔ پیش‌نویس'));
  await waitFor(() => expect(screen.getByText('انتشار پیش‌نویس')).toBeEnabled());
  expect(request.mock.calls[1]![1].body).toEqual({ action: 'draft', text, expectedVersion: 3 });
  fireEvent.click(screen.getByText('انتشار پیش‌نویس'));
  expect(request).toHaveBeenCalledTimes(3);
  fireEvent.click(screen.getByText('تأیید انتشار همین نسخه'));
  fireEvent.click(await screen.findByText('انتخاب نسخهٔ 2 برای پیش‌نویس'));
  expect(request.mock.calls[3]![1].body).toEqual({ action: 'publish', expectedVersion: 4 });
  expect(screen.getByRole('textbox')).toHaveValue('نسخه پیشین');
  expect(screen.getByText('انتشار پیش‌نویس')).toBeDisabled();
  expect(request).toHaveBeenCalledTimes(5);
  request.mockResolvedValueOnce({ data: { version: 6 } })
    .mockResolvedValueOnce({ data: { ...data, version: 6, draft: 'نسخه پیشین', published: text } });
  fireEvent.click(screen.getByText('ذخیرهٔ پیش‌نویس'));
  await waitFor(() => expect(screen.getByText('انتشار پیش‌نویس')).toBeEnabled());
  expect(request.mock.calls[5]![1].body).toEqual({ action: 'restore', expectedVersion: 5, source: 2 });
});

it('hides the editor and does not load content without settings access', () => {
  auth.user.permissions = [];
  request.mockClear();
  render(<PublicContentRoute />);
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

beforeEach(() => {
  auth.user.permissions = ['settings.manage'];
  auth.isRestoring = false;
  request.mockReset();
});

it('waits for session restoration before reading protected copy', () => {
  auth.isRestoring = true;
  render(<PublicContentRoute />);
  expect(screen.getByRole('status')).toHaveTextContent('در حال بررسی نشست');
  expect(request).not.toHaveBeenCalled();
});

it('recovers from a failed read and stages the default without publishing it', async () => {
  const data = { version: 4, draft: 'معرفی', published: 'معرفی', history: [] };
  request.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data })
    .mockResolvedValueOnce({ data: { version: 5 } })
    .mockResolvedValueOnce({ data: { ...data, draft: null, version: 5 } });
  render(<PublicContentRoute />);
  fireEvent.mouseDown(screen.getByRole('combobox'));
  fireEvent.click(await screen.findByRole('option', { name: 'راهنمای پرداخت' }));
  await screen.findByText('بارگیری متن ناموفق بود.');
  fireEvent.click(screen.getByText('بازخوانی نسخهٔ سرور'));
  fireEvent.click(await screen.findByText('انتخاب متن پیش‌فرض'));
  expect(screen.getByRole('textbox')).toHaveValue(PAGE_INTROS['help-payment']);
  fireEvent.click(screen.getByText('ذخیرهٔ پیش‌نویس'));
  await waitFor(() => expect(screen.getByText('انتشار پیش‌نویس')).toBeEnabled());
  expect(request.mock.calls[2]![1].body).toEqual({ action: 'draft', expectedVersion: 4, text: null });
  expect(screen.getByText('معرفی')).toBeInTheDocument();
});

it.each([
  ['STALE_VERSION', /نسخه تغییر کرده است/],
  ['AUTH_REAUTHENTICATION_REQUIRED', /ابتدا هویت خود/],
  ['INVALID_REQUEST', /متن فارسی کوتاه/],
  ['', /نتیجه تأیید نشد/],
] as const)('preserves the edited draft and shows a safe message on %s', async (code, message) => {
  const failure = code ? Object.assign(Object.create(ApiClientError.prototype), { code }) : new Error('offline');
  request.mockResolvedValueOnce({ data: { version: 0, draft: null, published: null, history: [] } })
    .mockRejectedValueOnce(failure);
  render(<PublicContentRoute />);
  fireEvent.mouseDown(screen.getByRole('combobox'));
  fireEvent.click(await screen.findByRole('option', { name: 'راهنمای پرداخت' }));
  const field = await screen.findByRole('textbox');
  fireEvent.change(field, { target: { value: 'س'.repeat(301) } });
  expect(screen.getByText('ذخیرهٔ پیش‌نویس')).toBeDisabled();
  fireEvent.change(field, { target: { value: 'متن تازه' } });
  fireEvent.click(screen.getByText('ذخیرهٔ پیش‌نویس'));
  expect(await screen.findByText(message)).toBeInTheDocument();
  expect(field).toHaveValue('متن تازه');
  expect(request).toHaveBeenCalledTimes(2);
});
