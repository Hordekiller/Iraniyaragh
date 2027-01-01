import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiClientError } from '@/lib/api/client';
import { InvoiceNoteCorrections } from './InvoiceNoteCorrections';

const state = vi.hoisted(() => ({ request: vi.fn(), permissions: ['invoices.read', 'invoices.correct'] }));
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => ({ user: { userId: 'operator', permissions: state.permissions } }) }));
vi.mock('@/lib/api/client', async original => ({ ...await original<object>(), apiFetch: state.request }));
vi.mock('@/lib/invoices/invoice-print', () => ({ prepareInvoicePrint: vi.fn(async () => undefined) }));
const view = () => <InvoiceNoteCorrections id="doc" number="S1" />;
const row = (version: number) => ({ data: { documentId: 'doc', number: 'S1-N' + version, version, note: 'note-' + version,
  reason: 'typo', delta: { currency: 'IRR', amount: '0' }, issuedAt: '2027-01-01T00:00:00Z' } });
const click = async (name: RegExp) => fireEvent.click(await screen.findByRole('button', { name }));
const failure = (code: string) => new ApiClientError({ code, message: '', requestId: 'test', statusCode: 404 });
beforeEach(() => { state.request.mockReset(); state.permissions = ['invoices.read', 'invoices.correct']; });
afterEach(() => vi.restoreAllMocks());

it('does not request private notes without both permissions', () => {
  state.permissions = ['invoices.read'];
  const page = render(view());
  state.permissions = ['invoices.correct'];
  page.rerender(view());
  expect(page.container).toBeEmptyDOMElement();
  expect(state.request).not.toHaveBeenCalled();
});

it('starts at zero, signs a note-only command and blocks blind retries after ambiguity', async () => {
  state.request.mockRejectedValueOnce(failure('INVOICE_DOCUMENT_NOT_FOUND')).mockResolvedValueOnce(row(1)).mockRejectedValueOnce(new Error('private'));
  render(view());
  await click(/بازخوانی/);
  for (const note of ['note-1', 'note-2']) {
    fireEvent.change(await screen.findByLabelText('یادداشت جایگزین'), { target: { value: note } });
    fireEvent.change(screen.getByLabelText('دلیل اصلاح'), { target: { value: 'typo' } });
    await click(/ثبت نهایی اصلاحیه/);
    if (note === 'note-1') await screen.findByText(/S1-N1/);
  }
  expect(state.request.mock.calls[1][1]).toMatchObject({ method: 'POST', headers: { 'Idempotency-Key': expect.any(String) },
    body: { note: 'note-1', reason: 'typo', expectedVersion: 0 } });
  expect(state.request.mock.calls[2][1].body.expectedVersion).toBe(1);
  expect(await screen.findByRole('alert')).not.toHaveTextContent('private');
  expect(screen.queryByLabelText('دلیل اصلاح')).toBeNull();
});

it('reads one historical version at a time and reauthorizes before separate printing', async () => {
  state.request.mockResolvedValueOnce(row(2)).mockResolvedValueOnce(row(1)).mockResolvedValueOnce(row(2)).mockResolvedValueOnce(row(2));
  const print = vi.spyOn(window, 'print').mockImplementation(() => {
    expect(document.querySelector('[data-note-print]')).toHaveTextContent('S1-N2');
  });
  render(view());
  await click(/بازخوانی/);
  await click(/قبلی/);
  await screen.findByText(/S1-N1/);
  expect(screen.queryByLabelText('دلیل اصلاح')).toBeNull();
  await click(/بعدی/);
  await screen.findByText(/S1-N2/);
  await click(/PDF/);
  await waitFor(() => expect(print).toHaveBeenCalledOnce());
  expect(state.request.mock.calls.map(([path]) => path.split('/').pop())).toEqual(['latest', '1', '2', '2']);
  expect(document.querySelector('[data-note-print]')).toBeNull();
});

it('fails closed on fresh MFA and an unexpected amount', async () => {
  const bad = row(1);
  bad.data.delta.amount = '1';
  state.request.mockRejectedValueOnce(failure('AUTH_REAUTHENTICATION_REQUIRED')).mockResolvedValueOnce(bad);
  render(view());
  await click(/بازخوانی/);
  expect(await screen.findByRole('alert')).toHaveTextContent('دومرحله');
  await click(/بازخوانی/);
  await screen.findByText(/نتیجه تأیید نشد/);
  expect(screen.queryByText(/S1-N1/)).toBeNull();
});
