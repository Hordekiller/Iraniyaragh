import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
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
