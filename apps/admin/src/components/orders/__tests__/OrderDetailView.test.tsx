import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ORDERS_MANAGE, ORDERS_READ } from '@/lib/orders/orders-permissions';
import { OrderDetailView } from '../OrderDetailView';

const mocks = vi.hoisted(() => ({
  user: null as { permissions: string[]; userId?: string; sessionId?: string } | null,
  measurementList: vi.fn(),
  documentCurrent: vi.fn(),
  getOrder: vi.fn(),
  getPicks: vi.fn(),
  startFulfillment: vi.fn(),
  markReady: vi.fn(),
  recordPick: vi.fn(),
  dispatchShipment: vi.fn(),
  registerTracking: vi.fn(),
  confirmDelivery: vi.fn(),
}));

vi.mock('@/lib/shipments/shipping-document-review-api', async imported => ({ ...await imported<typeof import('@/lib/shipments/shipping-document-review-api')>(), shippingDocumentReviewApi: { current: mocks.documentCurrent } }));

vi.mock('@/lib/shipments/shipping-measurements-api', () => ({ shippingMeasurementsApi: { list: mocks.measurementList } }));

vi.mock('@/lib/orders/orders-api', () => ({
  ordersApi: { listOrders: vi.fn(), getOrder: mocks.getOrder, getPicks: mocks.getPicks,
    startFulfillment: mocks.startFulfillment, markReady: mocks.markReady, recordPick: mocks.recordPick,
    dispatchShipment: mocks.dispatchShipment, registerTracking: mocks.registerTracking, confirmDelivery: mocks.confirmDelivery },
}));

vi.mock('@/lib/auth/AuthProvider', () => ({
  useAuth: () => ({ user: mocks.user, isAuthenticated: true, signIn: vi.fn(), signOut: vi.fn() }),
}));

const detail = {
  id: 'order-1042',
  number: 'IR-2026-1042',
  status: 'PAID' as const,
  payment: { latestStatus: 'PAID' as const, attemptCount: 1 },
  fulfillmentStatus: 'PROCESSING' as const,
  itemCount: 2,
  totals: {
    subtotal: { amount: '4650000', currency: 'IRR' as const },
    discount: { amount: '0', currency: 'IRR' as const },
    shipping: { amount: '80000', currency: 'IRR' as const },
    total: { amount: '4730000', currency: 'IRR' as const },
  },
  reservationExpiresAt: '2026-09-18T12:30:00Z',
  createdAt: '2026-09-18T10:00:00Z',
  updatedAt: '2026-09-18T11:00:00Z',
  customer: { id: 'customer-1', displayNameMasked: 'م*** ر***', mobileMasked: '0912*****67' },
  address: {
    provinceCode: '23',
    city: 'تهران',
    addressMasked: 'خ*** و***',
    postalCodeMasked: '123*****90',
    recipientMasked: 'م*** ر***',
    mobileMasked: '0912*****67',
  },
  shippingMethod: { code: 'standard', title: 'ارسال استاندارد' },
  pricePolicyRevision: 'price-2026-09',
  shippingPolicyRevision: 'shipping-2026-09',
  items: [
    {
      variantId: 'variant-1',
      sku: 'SKU-001',
      productTitle: 'یراق‌آلات کابینت',
      variantTitle: 'استیل',
      quantity: 2,
      unitPrice: { amount: '2325000', currency: 'IRR' as const },
      lineTotal: { amount: '4650000', currency: 'IRR' as const },
    },
  ],
  payments: [
    {
      id: 'payment-1',
      status: 'PAID' as const,
      amount: { amount: '4730000', currency: 'IRR' as const },
      createdAt: '2026-09-18T10:05:00Z',
      updatedAt: '2026-09-18T10:06:00Z',
    },
  ],
  fulfillment: {
    status: 'PROCESSING' as const,
    createdAt: '2026-09-18T10:10:00Z',
    updatedAt: '2026-09-18T10:20:00Z',
  },
  timeline: [
    {
      domain: 'ORDER' as const,
      from: 'PENDING_PAYMENT' as const,
      to: 'PAID' as const,
      reason: 'پرداخت تأیید شد',
      actor: null,
      requestId: 'request-order-1',
      createdAt: '2026-09-18T10:06:00Z',
    },
  ],
  audit: [
    {
      action: 'ORDER_READ_CREATED',
      actor: { id: 'staff-1', displayNameMasked: 'ک*** پ***' },
      requestId: 'request-audit-1',
      createdAt: '2026-09-18T10:00:00Z',
    },
  ],
  truncation: { items: false, payments: false, timeline: false, audit: false },
};

describe('OrderDetailView', () => {
  beforeEach(() => {
    mocks.user = { permissions: [ORDERS_READ] };
    mocks.getOrder.mockResolvedValue(detail);
    mocks.measurementList.mockResolvedValue({ items: [], nextBeforeRevision: null });
    mocks.getPicks.mockResolvedValue({
      fulfillment: { id: 'fulfillment-1', status: 'PROCESSING' },
      items: [{ orderItemId: 'item-1', sku: 'SKU-001', productTitle: 'یراق‌آلات کابینت', variantTitle: 'استیل', quantity: 2, pick: null }],
    });
    mocks.recordPick.mockResolvedValue(undefined);
    mocks.markReady.mockResolvedValue(undefined);
    mocks.startFulfillment.mockResolvedValue(undefined);
    mocks.dispatchShipment.mockResolvedValue(undefined);
    mocks.registerTracking.mockResolvedValue(undefined);
    mocks.confirmDelivery.mockResolvedValue(undefined);
  });

  afterEach(() => vi.clearAllMocks());

  it('renders the complete safe admin order contract', async () => {
    render(<OrderDetailView orderId="order-1042" />);

    expect(await screen.findByRole('heading', { name: 'سفارش IR-2026-1042' })).toBeInTheDocument();
    expect(screen.getAllByText('م*** ر***')).toHaveLength(2);
    expect(screen.getByText('خ*** و***')).toBeInTheDocument();
    expect(screen.getByText('یراق‌آلات کابینت')).toBeInTheDocument();
    expect(screen.getAllByText('۴٬۷۳۰٬۰۰۰ ریال').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('پرداخت تأیید شد')).toBeInTheDocument();
    expect(screen.getByText('ORDER_READ_CREATED')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'تلاش‌های پرداخت' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'خط زمانی وضعیت‌های سفارش' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'رویدادهای ممیزی سفارش' })).toBeInTheDocument();
  });

  it('only loads the weight history with shipments.read permission', async () => {
    const view = render(<OrderDetailView orderId="order-1042" />);
    await screen.findByRole('heading', { name: 'سفارش IR-2026-1042' });
    expect(mocks.measurementList).not.toHaveBeenCalled();
    mocks.user = { permissions: [ORDERS_READ, 'shipments.read'] };
    view.rerender(<OrderDetailView orderId="order-1042" />);
    expect(await screen.findByText('آخرین نسخه: بدون ثبت')).toBeInTheDocument();
    expect(mocks.measurementList).toHaveBeenCalledWith('order-1042', null, expect.any(AbortSignal));
  });

  it('permits independent document reviewer without shipments.read/manage, hides from ordinary staff', async () => {
    const view = render(<OrderDetailView orderId="order-1042" />);
    await screen.findByRole('heading', { name: 'سفارش IR-2026-1042' });
    expect(screen.queryByText('بازبینی مستقل مستندات هزینه حمل')).not.toBeInTheDocument();
    mocks.user = { permissions: [ORDERS_READ, 'shipping.costs.attest'], userId: 'reviewer', sessionId: 'session' };
    view.rerender(<OrderDetailView orderId="order-1042" />);
    expect(screen.getByText('بازبینی مستقل مستندات هزینه حمل')).toBeInTheDocument();
    expect(mocks.measurementList).not.toHaveBeenCalled();
    expect(mocks.documentCurrent).not.toHaveBeenCalled();
    mocks.user = { permissions: [ORDERS_READ, 'shipments.manage'], userId: 'reviewer', sessionId: 'session' };
    view.rerender(<OrderDetailView orderId="order-1042" />);
    expect(screen.queryByText('بازبینی مستقل مستندات هزینه حمل')).not.toBeInTheDocument();
  });

  it('labels an initial fulfillment event without a prior status', async () => {
    mocks.getOrder.mockResolvedValue({
      ...detail,
      timeline: [{
        domain: 'FULFILLMENT',
        from: null,
        to: 'PENDING',
        reason: 'PAYMENT_VERIFIED',
        actor: null,
        requestId: 'settlement-1',
        createdAt: '2026-09-18T10:10:00Z',
      }],
    });
    render(<OrderDetailView orderId="order-1042" />);

    expect(await screen.findByText('ایجاد اولیه')).toBeInTheDocument();
  });

  it('lets permitted staff record a pick and keeps ready disabled until proof is complete', async () => {
    mocks.user = { permissions: [ORDERS_READ, ORDERS_MANAGE] };
    render(<OrderDetailView orderId="order-1042" />);

    const ready = await screen.findByRole('button', { name: 'آمادهٔ ارسال' });
    expect(ready).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'ثبت برداشت' }));
    expect(await screen.findByText('برداشت قلم ثبت شد.')).toBeInTheDocument();
    expect(mocks.recordPick).toHaveBeenCalledWith('order-1042', 'item-1', 2, expect.any(String));
  });

  it('offers ready-to-ship only after every line has pick proof', async () => {
    mocks.user = { permissions: [ORDERS_READ, ORDERS_MANAGE] };
    mocks.getPicks.mockResolvedValue({
      fulfillment: { id: 'fulfillment-1', status: 'PROCESSING' },
      items: [{ orderItemId: 'item-1', sku: 'SKU-001', productTitle: 'یراق‌آلات کابینت', variantTitle: 'استیل', quantity: 2,
        pick: { id: 'pick-1', orderItemId: 'item-1', quantity: 2, actorId: 'staff-1', requestId: 'req-1', createdAt: '2026-09-18T10:12:00Z' } }],
    });
    render(<OrderDetailView orderId="order-1042" />);

    const ready = await screen.findByRole('button', { name: 'آمادهٔ ارسال' });
    expect(ready).toBeEnabled();
    fireEvent.click(ready);
    expect(await screen.findByText('سفارش آمادهٔ ارسال شد.')).toBeInTheDocument();
    expect(mocks.markReady).toHaveBeenCalledWith('order-1042', expect.any(String));
  });

  it('dispatches a ready order only with shipment permission and shows tracking', async () => {
    mocks.user = { permissions: [ORDERS_READ, 'shipments.manage'] };
    mocks.getOrder.mockResolvedValueOnce({ ...detail, fulfillment: { ...detail.fulfillment, status: 'READY_TO_SHIP' }, shipment: null })
      .mockResolvedValueOnce({ ...detail, fulfillment: { ...detail.fulfillment, status: 'SHIPPED' }, shipment: {
        id: 'shipment-1', carrier: 'post', trackingCode: 'PKG-1234', status: 'SHIPPED', dispatchedAt: '2026-09-18T11:00:00Z',
      } });
    render(<OrderDetailView orderId="order-1042" />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'حامل' }), { target: { value: 'post' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'کد رهگیری' }), { target: { value: 'PKG-1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'ثبت ارسال' }));
    expect(await screen.findByText('ارسال و کد رهگیری ثبت شد.')).toBeInTheDocument();
    expect(mocks.dispatchShipment).toHaveBeenCalledWith('order-1042', 'post', 'PKG-1234', expect.any(String));
    expect(screen.getByText('PKG-1234')).toBeInTheDocument();
  });

  it('does not expose deferred dispatch unless the backend reports readiness', async () => {
    mocks.user = { permissions: [ORDERS_READ, 'shipments.manage'] };
    mocks.getOrder.mockResolvedValue({ ...detail, shippingMethod: { code: 'post', title: 'پست' },
      fulfillment: { ...detail.fulfillment, status: 'READY_TO_SHIP' }, shipment: null });
    render(<OrderDetailView orderId="order-1042" />);
    await screen.findByRole('textbox', { name: 'حامل' });
    expect(screen.queryByRole('checkbox', { name: /مرسوله واقعاً/ })).not.toBeInTheDocument();
  });

  it('requires explicit handoff proof before deferred dispatch and allows exactly one later tracking entry', async () => {
    mocks.user = { permissions: [ORDERS_READ, 'shipments.manage'] };
    const ready = { ...detail, deferredTrackingAllowed: true, shippingMethod: { code: 'post', title: 'پست' }, fulfillment: { ...detail.fulfillment, status: 'READY_TO_SHIP' }, shipment: null };
    const pending = { ...ready, fulfillment: { ...detail.fulfillment, status: 'SHIPPED' }, shipment: {
      id: 'shipment-1', carrier: 'post', trackingCode: null, status: 'SHIPPED', dispatchedAt: '2026-09-18T11:00:00Z',
    } };
    mocks.getOrder.mockResolvedValueOnce(ready).mockResolvedValueOnce(pending).mockResolvedValueOnce({
      ...pending, shipment: { ...pending.shipment, trackingCode: 'PKG-5678' },
    });
    render(<OrderDetailView orderId="order-1042" />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'حامل' }), { target: { value: 'post' } });
    const submit = screen.getByRole('button', { name: 'ثبت ارسال' });
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /مرسوله واقعاً/ }));
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: 'مرجع واقعی تحویل به حامل' }), { target: { value: 'RECEIPT-1234' } });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    expect(await screen.findByText('تحویل به حامل ثبت شد؛ کد رهگیری هنوز ثبت نشده است.')).toBeInTheDocument();
    expect(mocks.dispatchShipment).toHaveBeenCalledWith('order-1042', 'post', null, expect.any(String), 'RECEIPT-1234');
    fireEvent.change(screen.getByRole('textbox', { name: 'کد رهگیری واقعی حامل' }), { target: { value: 'PKG-5678' } });
    fireEvent.click(screen.getByRole('button', { name: 'ثبت کد رهگیری' }));
    expect(await screen.findByText('کد رهگیری ثبت شد؛ مبلغ و وضعیت ارسال تغییر نکرد.')).toBeInTheDocument();
    expect(mocks.registerTracking).toHaveBeenCalledWith('order-1042', 'PKG-5678', expect.any(String));
    expect(screen.queryByRole('button', { name: 'ثبت کد رهگیری' })).not.toBeInTheDocument();
  });

  it.each(['DELIVERED', 'RETURNED'] as const)('allows genuine tracking to arrive after %s', async status => {
    mocks.user = { permissions: [ORDERS_READ, 'shipments.manage'] };
    const pending = { ...detail, fulfillment: { ...detail.fulfillment, status }, shipment: {
      id: 'shipment-1', carrier: 'post', trackingCode: null, status, dispatchedAt: '2026-09-18T11:00:00Z',
    } };
    mocks.getOrder.mockResolvedValueOnce(pending).mockResolvedValueOnce({
      ...pending, shipment: { ...pending.shipment, trackingCode: 'PKG-5678' },
    });
    render(<OrderDetailView orderId="order-1042" />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'کد رهگیری واقعی حامل' }), { target: { value: 'PKG-5678' } });
    fireEvent.click(screen.getByRole('button', { name: 'ثبت کد رهگیری' }));
    expect(await screen.findByText('کد رهگیری ثبت شد؛ مبلغ و وضعیت ارسال تغییر نکرد.')).toBeInTheDocument();
    expect(mocks.registerTracking).toHaveBeenCalledWith('order-1042', 'PKG-5678', expect.any(String));
  });

  it('attests delivery only for shipped orders with a proof reference', async () => {
    mocks.user = { permissions: [ORDERS_READ, 'shipments.manage'] };
    const shipped = { ...detail, fulfillment: { ...detail.fulfillment, status: 'SHIPPED' }, shipment: {
      id: 'shipment-1', carrier: 'post', trackingCode: 'PKG-1234', status: 'SHIPPED', dispatchedAt: '2026-09-18T11:00:00Z',
    } };
    mocks.getOrder.mockResolvedValueOnce(shipped).mockResolvedValueOnce({ ...shipped,
      fulfillment: { ...detail.fulfillment, status: 'DELIVERED' },
      shipment: { ...shipped.shipment, status: 'DELIVERED' },
      timeline: [...detail.timeline, { domain: 'FULFILLMENT', from: 'SHIPPED', to: 'DELIVERED', createdAt: '2026-09-18T12:00:00Z',
        reason: 'STAFF_DELIVERY_PROOF:POD-1234', actor: null, requestId: 'request-delivery-1' }],
    });
    render(<OrderDetailView orderId="order-1042" />);
    const button = await screen.findByRole('button', { name: 'تأیید تحویل با مرجع اثبات' });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: 'مرجع اثبات تحویل' }), { target: { value: 'POD-1234' } });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(await screen.findByText('تحویل مرسوله با مرجع اثبات ثبت شد.')).toBeInTheDocument();
    expect(mocks.confirmDelivery).toHaveBeenCalledWith('order-1042', 'POD-1234', expect.any(String));
    expect(screen.getByText(/تحویل تأیید شد/)).toBeInTheDocument();
  });

  it('passes an abort signal to the API', async () => {
    render(<OrderDetailView orderId="order-1042" />);

    await screen.findByRole('heading', { name: 'سفارش IR-2026-1042' });
    expect(mocks.getOrder).toHaveBeenCalledWith('order-1042', expect.any(AbortSignal));
  });

  it('shows a forbidden state and does not request detail without orders.read', async () => {
    mocks.user = { permissions: [] };
    render(<OrderDetailView orderId="order-1042" />);

    expect(await screen.findByText('دسترسی ندارید')).toBeInTheDocument();
    expect(mocks.getOrder).not.toHaveBeenCalled();
  });

  it('renders the not-found state for an unknown order', async () => {
    mocks.getOrder.mockRejectedValue(new Error('سفارش یافت نشد.'));
    render(<OrderDetailView orderId="missing" />);

    expect(await screen.findByText('سفارش یافت نشد')).toBeInTheDocument();
  });

  it('warns when a bounded history is truncated', async () => {
    mocks.getOrder.mockResolvedValue({ ...detail, truncation: { ...detail.truncation, audit: true } });
    render(<OrderDetailView orderId="order-1042" />);

    expect(await screen.findByText(/رویدادهای ممیزی به سقف نمایش رسیده/)).toBeInTheDocument();
  });
});
