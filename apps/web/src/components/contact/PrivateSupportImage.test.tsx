import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PrivateSupportImage } from './PrivateSupportImage'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('loads only on deliberate click, draws in memory and never places source bytes in markup', async () => {
  const load = vi.fn().mockResolvedValue({ mime: 'image/jpeg', imageBase64: 'YWJj' })
  const drawImage = vi.fn()
  const close = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 20, height: 15, close }))
  const view = render(<PrivateSupportImage load={load} />)
  expect(load).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'مشاهده تصویر خصوصی' }))
  await waitFor(() => expect(screen.getByRole('img', { name: 'تصویر خصوصی گفتگو' })).toBeVisible())
  expect(load).toHaveBeenCalledTimes(1)
  expect(drawImage).toHaveBeenCalledTimes(1)
  expect(close).toHaveBeenCalledTimes(1)
  expect(view.container.innerHTML).not.toContain('YWJj')
  expect(view.container.querySelector('img')).toBeNull()
  fireEvent(window, new Event('pagehide'))
  expect(view.container.querySelector('canvas')?.width).toBe(0)
  expect(screen.queryByRole('img', { name: 'تصویر خصوصی گفتگو' })).toBeNull()
})

it('rejects bad content before decoding and allows manual retry', async () => {
  const load = vi.fn().mockResolvedValueOnce({ mime: 'image/svg+xml', imageBase64: 'YWJj' }).mockRejectedValueOnce(Error('offline'))
  const decoder = vi.fn()
  vi.stubGlobal('createImageBitmap', decoder)
  render(<PrivateSupportImage load={load} />)
  const button = screen.getByRole('button', { name: 'مشاهده تصویر خصوصی' })
  fireEvent.click(button)
  await screen.findByText('تصویر دریافت نشد. دوباره تلاش کنید.')
  expect(decoder).not.toHaveBeenCalled()
  fireEvent.click(button)
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2))
})

it('clears the pending image on pagehide and discards a late response', async () => {
  let finish!: (data: { mime: string; imageBase64: string }) => void
  const load = vi.fn().mockReturnValue(new Promise(resolve => { finish = resolve }))
  const decoder = vi.fn()
  vi.stubGlobal('createImageBitmap', decoder)
  render(<PrivateSupportImage load={load} />)
  fireEvent.click(screen.getByRole('button', { name: 'مشاهده تصویر خصوصی' }))
  fireEvent(window, new Event('pagehide'))
  await act(async () => { finish({ mime: 'image/jpeg', imageBase64: 'YWJj' }) })
  expect(decoder).not.toHaveBeenCalled()
  expect(screen.queryByRole('img', { name: 'تصویر خصوصی گفتگو' })).toBeNull()
})

it('closes decoded oversized images and refuses to render when a canvas context is unavailable', async () => {
  const load = vi.fn().mockResolvedValue({ mime: 'image/jpeg', imageBase64: 'YWJj' })
  const close = vi.fn()
  const decoder = vi.fn().mockResolvedValueOnce({ width: 1025, height: 20, close })
    .mockResolvedValueOnce({ width: 20, height: 20, close })
  vi.stubGlobal('createImageBitmap', decoder)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  render(<PrivateSupportImage load={load} />)
  const button = screen.getByRole('button', { name: 'مشاهده تصویر خصوصی' })
  fireEvent.click(button)
  await screen.findByText('تصویر دریافت نشد. دوباره تلاش کنید.')
  expect(close).toHaveBeenCalledTimes(1)
  fireEvent.click(button)
  await waitFor(() => expect(close).toHaveBeenCalledTimes(2))
  expect(screen.queryByRole('img', { name: 'تصویر خصوصی گفتگو' })).toBeNull()
})
