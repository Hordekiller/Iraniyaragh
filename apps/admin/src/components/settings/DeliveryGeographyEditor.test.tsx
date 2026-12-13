import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DeliveryGeographyEditor } from './DeliveryGeographyEditor';
import { publishDeliveryGeography, readAdminDeliveryGeography } from '@/lib/settings/delivery-geography-api';

vi.mock('@/lib/settings/delivery-geography-api', () => ({
  readAdminDeliveryGeography: vi.fn(), publishDeliveryGeography: vi.fn(),
}));

describe('delivery geography editor', () => {
  it('loads the complete reviewed snapshot as a draft and publishes once with the current revision', async () => {
    vi.mocked(readAdminDeliveryGeography).mockResolvedValue({ version: 2, sourceUrl: null, provinces: [] });
    vi.mocked(publishDeliveryGeography).mockResolvedValue({ version: 3, sourceUrl: null, provinces: [] });
    render(<DeliveryGeographyEditor />);
    const load = screen.getByRole('button', { name: 'بارگیری فهرست کشوری ۱۴۰۴' });
    await waitFor(() => expect(load).toBeEnabled());
    fireEvent.click(load);
    const preview = await screen.findByText(/برای بررسی سرور آماده‌اند/u);
    expect(preview).toHaveTextContent(/۳۱ استان و ۱٬۴۸۱ شهر/u);
    expect(publishDeliveryGeography).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'انتشار نسخهٔ مرجع' }));
    await waitFor(() => expect(publishDeliveryGeography).toHaveBeenCalledOnce());
    expect(publishDeliveryGeography).toHaveBeenCalledWith(expect.objectContaining({
      expectedVersion: 2,
      provinces: expect.arrayContaining([expect.objectContaining({ id: 'sci-province-30', code: 'ALB',
        cities: expect.arrayContaining([expect.objectContaining({ id: 'sci-city-1590', name: 'کرج' })]) })]),
    }), expect.stringMatching(/^delivery-geography-/u));
    expect(await screen.findByText('نسخهٔ ۳ منتشر شد.')).toBeInTheDocument();
  });

  it('shows a failed catalog read and reloads the published reference on demand', async () => {
    vi.mocked(readAdminDeliveryGeography).mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ version: 1, sourceUrl: 'https://reference.example.test', provinces: [] });
    render(<DeliveryGeographyEditor />);
    expect(await screen.findByText('دریافت مرجع مقصد انجام نشد.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'دریافت نسخهٔ فعلی' }));
    expect(await screen.findByText('نسخهٔ فعلی ۱، شامل ۰ استان')).toBeVisible();
  });
});
