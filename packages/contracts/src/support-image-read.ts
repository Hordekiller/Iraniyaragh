/**
 * Shared browser-side private image read/presentation boundary. This module has
 * no React, server, storage or transport dependency and no import-time DOM work.
 * Callers supply their already-authenticated no-store request and a private canvas.
 */
export type PrivateSupportImageWire = { mime: string; imageBase64: string };
export type PrivateSupportImagePhase = 'idle' | 'loading' | 'shown' | 'error';
export const privateImageStatus: Readonly<Record<PrivateSupportImagePhase, string>> = {
  idle: '', loading: 'در حال دریافت تصویر…', shown: '',
  error: 'تصویر دریافت نشد. دوباره تلاش کنید.',
};

const MAX_BYTES = 256 * 1024;
const MAX_BASE64 = 4 * Math.ceil(MAX_BYTES / 3);

function clearCanvas(node: HTMLCanvasElement | null) {
  if (node) { node.width = 0; node.height = 0; }
}

async function privateBitmap(data: PrivateSupportImageWire): Promise<ImageBitmap> {
  if (data.mime !== 'image/jpeg' || typeof data.imageBase64 !== 'string' ||
      data.imageBase64.length > MAX_BASE64 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(data.imageBase64)) {
    throw new Error('Private image data invalid');
  }
  const bytes = Uint8Array.from(atob(data.imageBase64), char => char.charCodeAt(0));
  if (!bytes.length || bytes.length > MAX_BYTES) throw new Error('Private image size invalid');
  return createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
}

export function createPrivateSupportImageViewer(
  canvas: () => HTMLCanvasElement | null,
  changed: (phase: PrivateSupportImagePhase) => void,
) {
  let active = true;
  let epoch = 0;
  let phase: PrivateSupportImagePhase = 'idle';
  const setPhase = (next: PrivateSupportImagePhase) => { phase = next; changed(next); };
  const reset = () => { epoch++; clearCanvas(canvas()); setPhase('idle'); };
  window.addEventListener('pagehide', reset);
  async function open(load: () => Promise<PrivateSupportImageWire>) {
    if (!active || phase === 'loading' || phase === 'shown') return;
    const episode = epoch;
    const current = () => active && epoch === episode;
    setPhase('loading');
    try {
      const data = await load();
      if (!current()) return;
      const image = await privateBitmap(data);
      try {
        const node = canvas();
        if (!current() || !node) return;
        if (image.width > 1024 || image.height > 1024) throw new Error('Private image dimensions invalid');
        node.width = image.width;
        node.height = image.height;
        const context = node.getContext('2d');
        if (!context) throw new Error('Private canvas unavailable');
        context.drawImage(image, 0, 0);
        setPhase('shown');
      } finally { image.close(); }
    } catch { if (current()) setPhase('error'); }
  }
  return {
    open,
    dispose() {
      active = false;
      epoch++;
      window.removeEventListener('pagehide', reset);
      clearCanvas(canvas());
    },
  };
}
