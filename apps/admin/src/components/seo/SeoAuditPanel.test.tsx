import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applySeoBulk, getSeoAudit, previewSeoBulk } from '@/lib/seo/seo-api';
import { SeoAuditPanel } from './SeoAuditPanel';

vi.mock('@/lib/seo/seo-api', () => ({ getSeoAudit: vi.fn(), previewSeoBulk: vi.fn(), applySeoBulk: vi.fn() }));
vi.mock('@/lib/catalog/catalog-api', () => ({ createIdempotencyKey: () => 'seo-bulk-test-key' }));

const audit = {
  kind: 'products', issue: 'automatic_title', source: 'database', checkedAt: '2026-11-30T00:00:00Z',
  items: [{ id: 'p1', name: 'لولای کابینت', slug: 'hinge', titleSource: 'automatic', descriptionSource: 'manual' }],
  counts: { automatic_title: 1, automatic_description: 0, missing_content: 0, missing_alt: 0, duplicate_title: null, duplicate_description: null },
  meta: { page: 1, perPage: 25, total: 1, pages: 1 },
};

describe('SEO audit and bulk review', () => {
  beforeEach(() => {
    vi.mocked(getSeoAudit).mockResolvedValue(audit as never);
    vi.mocked(previewSeoBulk).mockResolvedValue({ kind: 'products', mode: 'generate', fields: ['seoTitle'], changedCount: 1, previewDigest: 'digest', proposals: [{ id: 'p1', name: 'لولای کابینت', seoTitle: null, seoDescription: 'شرح', nextTitle: 'لولای کابینت', nextDescription: 'شرح' }] } as never);
    vi.mocked(applySeoBulk).mockResolvedValue({ appliedCount: 1, previewDigest: 'digest' });
  });

  it('requires a visible preview and an explicit confirm before applying a selected change', async () => {
    render(<SeoAuditPanel canRead canWrite />);
    expect(await screen.findByText('لولای کابینت')).toBeInTheDocument();
    expect(applySeoBulk).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'انتخاب لولای کابینت برای عملیات گروهی' }));
    fireEvent.click(screen.getByRole('button', { name: 'پیش‌نمایش تغییرات' }));
    expect(await screen.findByText('بازبینی عملیات گروهی SEO')).toBeInTheDocument();
    expect(applySeoBulk).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'تأیید و اعمال' }));
    await waitFor(() => expect(applySeoBulk).toHaveBeenCalledWith(expect.objectContaining({ ids: ['p1'], previewDigest: 'digest' }), 'seo-bulk-test-key'));
    await waitFor(() => expect(screen.queryByText('بازبینی عملیات گروهی SEO')).not.toBeInTheDocument());
  });

  it('does not show bulk selection to a catalog reader', async () => {
    render(<SeoAuditPanel canRead canWrite={false} />);
    expect(await screen.findByText('لولای کابینت')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
    expect(screen.queryByRole('checkbox', { name: /انتخاب لولای کابینت/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'پیش‌نمایش تغییرات' })).not.toBeInTheDocument();
  });

  it('applies search, issue and pagination filters to the database audit request', async () => {
    vi.mocked(getSeoAudit).mockImplementation(async input => ({
      ...audit, kind: input.kind, issue: input.issue,
      meta: { ...audit.meta, page: input.page, pages: 2 },
    } as never));
    render(<SeoAuditPanel canRead canWrite={false} />);
    expect(await screen.findByText('لولای کابینت')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'جستجو در نام' }), { target: { value: '  لولا  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'جستجو' }));
    await waitFor(() => expect(getSeoAudit).toHaveBeenCalledWith(expect.objectContaining({ search: 'لولا', page: 1 }), expect.any(AbortSignal)));
    fireEvent.click(screen.getByRole('button', { name: 'صفحهٔ بعد' }));
    await waitFor(() => expect(getSeoAudit).toHaveBeenCalledWith(expect.objectContaining({ search: 'لولا', page: 2 }), expect.any(AbortSignal)));
    fireEvent.click(screen.getByRole('button', { name: 'صفحهٔ قبل' }));
    await waitFor(() => expect(getSeoAudit).toHaveBeenCalledWith(expect.objectContaining({ search: 'لولا', page: 1 }), expect.any(AbortSignal)));
    fireEvent.click(screen.getByRole('button', { name: /توضیح خودکار نیازمند بازبینی:/ }));
    await waitFor(() => expect(getSeoAudit).toHaveBeenCalledWith(expect.objectContaining({ issue: 'automatic_description', page: 1 }), expect.any(AbortSignal)));
  });

  it('lets the operator cancel a reset preview without applying any change', async () => {
    render(<SeoAuditPanel canRead canWrite />);
    expect(await screen.findByText('لولای کابینت')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'انتخاب لولای کابینت برای عملیات گروهی' }));
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'نوع عملیات گروهی' }));
    fireEvent.click(screen.getByRole('option', { name: 'بازگشت به متادیتای خودکار' }));
    fireEvent.click(screen.getByRole('button', { name: 'پیش‌نمایش تغییرات' }));
    expect(await screen.findByText('بازبینی عملیات گروهی SEO')).toBeInTheDocument();
    expect(previewSeoBulk).toHaveBeenCalledWith(expect.objectContaining({ mode: 'reset', ids: ['p1'] }));
    fireEvent.click(screen.getByRole('button', { name: 'انصراف' }));
    await waitFor(() => expect(screen.queryByText('بازبینی عملیات گروهی SEO')).not.toBeInTheDocument());
    expect(applySeoBulk).not.toHaveBeenCalled();
  });

  it('reports preview and apply failures without claiming that changes were saved', async () => {
    vi.mocked(previewSeoBulk).mockRejectedValueOnce(new Error('پیش‌نمایش در دسترس نیست'));
    vi.mocked(applySeoBulk).mockRejectedValueOnce(new Error('نسخه تغییر کرده است'));
    render(<SeoAuditPanel canRead canWrite />);
    expect(await screen.findByText('لولای کابینت')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'انتخاب لولای کابینت برای عملیات گروهی' }));
    fireEvent.click(screen.getByRole('button', { name: 'پیش‌نمایش تغییرات' }));
    expect(await screen.findByText('پیش‌نمایش در دسترس نیست')).toBeInTheDocument();
    expect(applySeoBulk).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'پیش‌نمایش تغییرات' }));
    expect(await screen.findByText('بازبینی عملیات گروهی SEO')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'تأیید و اعمال' }));
    expect((await screen.findAllByText('نسخه تغییر کرده است')).length).toBeGreaterThan(0);
    expect(screen.getByText('بازبینی عملیات گروهی SEO')).toBeInTheDocument();
  });
});
