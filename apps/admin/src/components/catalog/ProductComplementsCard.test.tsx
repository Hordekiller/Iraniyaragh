import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiClientError } from '@/lib/api/client';
import { ProductComplementsCard } from './ProductComplementsCard';

const mock = vi.hoisted(() => ({
  getProductComplements: vi.fn(),
  listProducts: vi.fn(),
  saveProductComplements: vi.fn(),
}));

vi.mock('@/lib/catalog/catalog-api', () => ({
  ...mock,
  createIdempotencyKey: () => 'products-rule-test-key',
}));

const first = { id: 'first', name: 'لولای اول', slug: 'first-hinge' };
const second = { id: 'second', name: 'لولای دوم', slug: 'second-hinge' };

beforeEach(() => {
  vi.resetAllMocks();
  mock.getProductComplements.mockResolvedValue({ version: 1, items: [first] });
  mock.listProducts.mockResolvedValue({ items: [second] });
});

async function selectSecond() {
  const input = await screen.findByRole('combobox', { name: 'انتخاب کالای مکمل' });
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: 'لولای دوم' } });
  fireEvent.click(await screen.findByRole('option', { name: 'لولای دوم' }));
}

it('adds a discovered product in order and retries the same payload and key after an uncertain save', async () => {
  mock.saveProductComplements.mockRejectedValueOnce(new Error('connection lost'))
    .mockResolvedValueOnce({ version: 2, items: [first, second] });
  render(<ProductComplementsCard productId="product" canWrite />);

  await selectSecond();
  fireEvent.click(screen.getByRole('button', { name: 'ذخیرهٔ محصولات مکمل' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('نتیجهٔ ثبت مشخص نیست');
  fireEvent.click(screen.getByRole('button', { name: 'ارسال دوبارهٔ همان درخواست' }));
  expect(await screen.findByText('فهرست محصولات مکمل ثبت شد.')).toBeInTheDocument();
  expect(mock.saveProductComplements.mock.calls).toEqual([
    ['product', { expectedVersion: 1, productIds: ['first', 'second'] }, 'products-rule-test-key'],
    ['product', { expectedVersion: 1, productIds: ['first', 'second'] }, 'products-rule-test-key'],
  ]);
});

it('reloads an authoritative list after a version conflict', async () => {
  mock.saveProductComplements.mockRejectedValueOnce(new ApiClientError({ code: 'STALE_VERSION', statusCode: 409, requestId: 'test-complements', message: 'stale' }));
  mock.getProductComplements.mockResolvedValueOnce({ version: 1, items: [first] }).mockResolvedValueOnce({ version: 2, items: [second] });
  render(<ProductComplementsCard productId="product" canWrite />);

  await selectSecond();
  fireEvent.click(screen.getByRole('button', { name: 'ذخیرهٔ محصولات مکمل' }));
  fireEvent.click(await screen.findByRole('button', { name: 'دریافت فهرست ثبت‌شده' }));
  await waitFor(() => expect(screen.queryByText('لولای اول')).not.toBeInTheDocument());
  expect(screen.getByText('لولای دوم')).toBeInTheDocument();
});

it('renders the saved list without editor controls for read-only staff', async () => {
  render(<ProductComplementsCard productId="product" canWrite={false} />);
  expect(await screen.findByText('لولای اول')).toBeInTheDocument();
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
});
