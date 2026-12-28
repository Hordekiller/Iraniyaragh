import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@/components/ui/FeedbackProvider';
import { CATALOG_MEDIA_READ, CATALOG_READ, CATALOG_WRITE } from '@/lib/catalog/catalog-permissions';
import type { AttributeDefinitionSummary, ProductDetail } from '@iranyaragh/contracts';
import { ProductDetailView } from '../ProductDetailView';

const mocks = vi.hoisted(() => ({
  user: { permissions: [] as string[] },
  getProduct: vi.fn(),
  listBrands: vi.fn(),
  updateProductBrand: vi.fn(),
  listAttributes: vi.fn(),
  configureProductAttributes: vi.fn(),
  changeProductStatus: vi.fn(),
  changeVariantStatus: vi.fn(),
  updateVariant: vi.fn(),
  updateVariantPrice: vi.fn(),
  getVariantPriceHistory: vi.fn(),
  getAttribute: vi.fn(),
  previewVariantGeneration: vi.fn(),
  generateVariants: vi.fn(),
}));

vi.mock('@/lib/auth/AuthProvider', () => ({
  useAuth: () => ({ user: mocks.user }),
}));

vi.mock('@/lib/catalog/catalog-api', () => ({
  getProduct: mocks.getProduct,
  listAttributes: mocks.listAttributes,
  getProductComplements: vi.fn(async () => ({ version: 0, items: [] })),
  configureProductAttributes: mocks.configureProductAttributes,
  changeProductStatus: mocks.changeProductStatus,
  changeVariantStatus: mocks.changeVariantStatus,
  updateVariant: mocks.updateVariant,
  updateVariantPrice: mocks.updateVariantPrice,
  getVariantPriceHistory: mocks.getVariantPriceHistory,
  getAttribute: mocks.getAttribute,
  previewVariantGeneration: mocks.previewVariantGeneration,
  generateVariants: mocks.generateVariants,
  updateProductDescription: vi.fn(),
  listBrands: mocks.listBrands,
  updateProductBrand: mocks.updateProductBrand,
  createIdempotencyKey: (prefix: string) => `${prefix}-key`,
}));

vi.mock('@/components/editor/RichTextEditor', () => ({
  RichTextEditor: ({ value }: { value: string }) => <textarea data-testid="rte" readOnly value={value} />,
}));

const colorAttribute: AttributeDefinitionSummary = {
  id: 'attr-color',
  code: 'color',
  name: 'رنگ',
  description: null,
  status: 'ACTIVE',
  optionCount: 2,
  version: 1,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const product: ProductDetail = {
  id: 'p1',
  name: 'قفل دستگیره‌ای',
  slug: 'lock-handle',
  status: 'PUBLISHED',
  version: 3,
  brandId: 'b1',
  categoryId: 'c1',
  brand: { id: 'b1', name: 'آبان لک', slug: 'abanlock', productCount: 1 },
  category: { id: 'c1', name: 'قفل‌ها', slug: 'locks', parentId: null, productCount: 1 },
  description: 'توضیح نمونه',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
  attributes: [{ attributeCode: 'color', attributeName: 'رنگ', isVariantAxis: true, isRequired: true }],
  variants: [
    {
      id: 'v1',
      sku: 'LOCK-RED-M',
      title: 'قرمز',
      status: 'ACTIVE',
      isActive: true,
      version: 1,
      costPrice: { amount: '1500', currency: 'IRR' },
      salePrice: { amount: '2500', currency: 'IRR' },
      attributeValues: [
        { attributeCode: 'color', attributeName: 'رنگ', optionCode: 'red', optionLabel: 'قرمز', isVariantAxis: true },
      ],
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  ],
};

function renderView() {
  return render(
    <FeedbackProvider>
      <ProductDetailView productId="p1" />
    </FeedbackProvider>,
  );
}

describe('ProductDetailView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = { permissions: [CATALOG_READ, CATALOG_WRITE] };
    mocks.getProduct.mockResolvedValue({ product });
    mocks.listBrands.mockResolvedValue([product.brand, { id: 'verified', name: 'برند تأییدشده', slug: 'verified', productCount: 1 }]);
    mocks.updateProductBrand.mockResolvedValue({});
    mocks.listAttributes.mockResolvedValue({ items: [colorAttribute] });
    mocks.configureProductAttributes.mockResolvedValue({ product });
    mocks.getVariantPriceHistory.mockResolvedValue({ items: [] });
    mocks.getAttribute.mockResolvedValue({
      attribute: { ...colorAttribute, options: [] },
    });
  });

  it('blocks access without catalog.read', async () => {
    mocks.user = { permissions: [] };
    renderView();
    expect(await screen.findByText('دسترسی ندارید')).toBeInTheDocument();
    expect(screen.getByText('حساب شما برای مشاهدهٔ کاتالوگ مجوز ندارد.')).toBeInTheDocument();
  });

  it('renders the product details, specifications and variant rows', async () => {
    renderView();
    expect((await screen.findAllByText('قفل دستگیره‌ای')).length).toBeGreaterThan(0);
    expect(screen.getByText('آبان لک')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'اصلاح برند کالا' })).toBeEnabled();
    expect(screen.getByText('قفل‌ها')).toBeInTheDocument();
    expect(screen.getByText('lock-handle')).toBeInTheDocument();
    expect(screen.getByTestId('rte')).toHaveValue('توضیح نمونه');
    expect(screen.getByText('LOCK-RED-M')).toBeInTheDocument();
    expect(screen.getByText('رنگ: قرمز')).toBeInTheDocument();
  });

  it('marks SKU measurement status, including incomplete legacy variants, without granting edit access', async () => {
    mocks.user = { permissions: [CATALOG_READ] };
    const measured = { ...product.variants[0], logistics: { lengthMm: 101, widthMm: 51, heightMm: 31, shippingClass: 'LONG' as const, measurementStatus: 'VERIFIED' as const, measuredAt: '2026-12-22T18:00:00Z' } };
    mocks.getProduct.mockResolvedValue({ product: { ...product, variants: [measured, { ...product.variants[0], id: 'legacy', sku: 'LEGACY' }] } });
    renderView();
    expect(await screen.findByText('اندازه‌گیری تأییدشده')).toBeInTheDocument();
    expect(screen.getByText('نیازمند اندازه‌گیری')).toBeInTheDocument();
    expect(screen.queryByLabelText('اقدامات LOCK-RED-M')).not.toBeInTheDocument();
  });

  it('provides the media continuation path to users who can read product media', async () => {
    mocks.user = { permissions: [CATALOG_READ, CATALOG_MEDIA_READ] };
    renderView();
    expect(await screen.findByRole('link', { name: 'مدیریت رسانه' })).toHaveAttribute('href', '/catalog/products/p1/media');
  });

  it('keeps read-only access from exposing mutation controls', async () => {
    mocks.user = { permissions: [CATALOG_READ] };
    renderView();
    expect(
      await screen.findByText('حساب شما فقط دسترسی خواندن دارد؛ ویرایش تنوع‌ها و ویژگی‌ها غیرفعال است.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'تولید تنوع از محورها' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'اصلاح برند کالا' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('اقدامات LOCK-RED-M')).not.toBeInTheDocument();
  });


  it('hides the brand correction action for archived products, even for writers', async () => {
    mocks.getProduct.mockResolvedValue({ product: { ...product, status: 'ARCHIVED' } });
    renderView();
    expect(await screen.findByText('آبان لک')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'اصلاح برند کالا' })).not.toBeInTheDocument();
  });

  async function correctBrandWithResponse(response: ProductDetail) {
    mocks.getProduct.mockResolvedValueOnce({ product }).mockResolvedValueOnce({ product: response });
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'اصلاح برند کالا' }));
    const dialog = await screen.findByRole('dialog', { name: 'اصلاح برند کالا' });
    const field = within(dialog).getByRole('combobox');
    await waitFor(() => {
      expect(field).toBeEnabled();
      expect(within(field).getByRole('option', { name: 'برند تأییدشده (verified)' })).toBeInTheDocument();
    });
    fireEvent.change(field, { target: { value: 'verified' } });
    expect(field).toHaveValue('verified');
    const save = within(dialog).getByRole('button', { name: 'تأیید و ذخیرهٔ برند' });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    expect(mocks.updateProductBrand).toHaveBeenCalledExactlyOnceWith('p1', { brandId: 'verified', expectedVersion: 3 }, 'product-brand-key');
    await waitFor(() => expect(dialog).not.toBeInTheDocument(), { timeout: 3000 });
  }

  const corrected = {
    ...product, brandId: 'verified',
    brand: { id: 'verified', name: 'برند تأییدشده', slug: 'verified', productCount: 1 },
    version: 4,
  };

  it('refreshes brand and version in the parent view after the saved correction', async () => {
    await correctBrandWithResponse(corrected);
    expect(screen.getByText('برند تأییدشده')).toBeVisible();
    expect(screen.queryByText('آبان لک')).not.toBeInTheDocument();
    expect(screen.getByText('LOCK-RED-M')).toBeVisible();
  });

  it.each([
    ['older version', { ...corrected, version: 2 }],
    ['missing version', { ...corrected, version: undefined }],
    ['different identity', { ...corrected, id: 'p2' }],
  ] as const)('preserves the current product when the post-save read returns %s', async (_label, response) => {
    await correctBrandWithResponse(response);
    expect(screen.getByText('آبان لک')).toBeVisible();
    expect(screen.queryByText('برند تأییدشده')).not.toBeInTheDocument();
    expect(screen.getByText('LOCK-RED-M')).toBeVisible();
  });

  it('opens the variant generation dialog for writers', async () => {
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'تولید تنوع از محورها' }));
    expect(
      await screen.findByRole('dialog', { name: 'تولید تنوع از محورها' }),
    ).toBeInTheDocument();
    expect(mocks.getAttribute).toHaveBeenCalledWith('attr-color', expect.any(AbortSignal));
  });

  it('surfaces load failures without rendering the body', async () => {
    mocks.getProduct.mockRejectedValue(new Error('601'));
    renderView();
    expect(await screen.findByText('601')).toBeInTheDocument();
    expect(screen.queryByText('مشخصات')).not.toBeInTheDocument();
  });
});
