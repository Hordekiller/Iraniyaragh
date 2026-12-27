'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, Stack, Typography } from '@mui/material';
import { createPrivateSupportImageViewer, privateImageStatus, type PrivateSupportImagePhase, type PrivateSupportImageWire } from '../../../../../packages/contracts/src/support-image-read';

export function PrivateSupportImage({ load }: { load: () => Promise<PrivateSupportImageWire> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const session = useRef<ReturnType<typeof createPrivateSupportImageViewer>>(null);
  const [phase, report] = useState<PrivateSupportImagePhase>('idle');
  useEffect(() => {
    const handle = createPrivateSupportImageViewer(() => canvas.current, report);
    session.current = handle;
    return handle.dispose;
  }, []);
  const shown = phase === 'shown';
  const status = privateImageStatus[phase];
  return <Stack spacing={1} alignItems="flex-start">
    {shown ? null : <Button variant="outlined" size="small" disabled={phase === 'loading'} onClick={() => { void session.current?.open(load); }}>مشاهده تصویر خصوصی</Button>}
    <canvas ref={canvas} role="img" aria-label="تصویر خصوصی گفتگو" hidden={!shown} style={{ maxWidth: '100%', height: 'auto' }} />
    {status ? <Typography component="span" variant="body2" role="status">{status}</Typography> : null}
  </Stack>;
}
