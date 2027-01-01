'use client';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Paper, Stack, TextField, Typography } from '@mui/material';
import { useAuth } from '@/lib/auth/AuthProvider';
import { getAccessToken } from '@/lib/auth/token-store';
import { apiFetch, ApiClientError } from '@/lib/api/client';
import { randomUuid } from '@/lib/crypto/random-uuid';
import { prepareInvoicePrint } from '@/lib/invoices/invoice-print';
import styles from './InvoicePrint.module.css';

type Props = { id: string; number: string };
type Receipt = {
  documentId: string; version: number; number: string; issuedAt: string;
  note: string; reason: string; delta: { amount: string; currency: string };
};

export function InvoiceNoteCorrections(props: Props) {
  const { user } = useAuth();
  if (!user?.permissions.includes('invoices.correct') || !user.permissions.includes('invoices.read')) return null;
  return <Notes key={user.userId + ':' + props.id} {...props} />;
}

function Notes({ id, number }: Props) {
  const root = '/invoices/admin/documents/' + encodeURIComponent(id) + '/note-corrections';
  const [row, setRow] = useState<Receipt | null>();
  const [latest, setLatest] = useState(0);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sheet = useRef<HTMLElement>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function command(action: 'latest' | 'save' | 'print' | number) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    const options = { token: getAccessToken(), signal: controller.signal };
    try {
      const version = action === 'print' ? row?.version : action;
      const result = action === 'save'
        ? await apiFetch<Receipt>(root, { ...options, method: 'POST', headers: { 'Idempotency-Key': randomUuid() },
            body: { expectedVersion: latest, note: note.trim(), reason: reason.trim() } })
        : await apiFetch<Receipt>(root + '/' + version, options);
      if (controller.signal.aborted) return;
      const receipt = result.data;
      if (receipt.documentId !== id || receipt.number !== number + '-N' + receipt.version ||
          receipt.delta.currency !== 'IRR' || receipt.delta.amount !== '0' ||
          (typeof version === 'number' && receipt.version !== version) ||
          (action === 'save' && receipt.version !== latest + 1)) throw new Error('Invalid correction receipt');
      if (action === 'print') {
        const current = sheet.current;
        if (!current || receipt.note !== row?.note || receipt.reason !== row.reason) throw new Error('Reload required');
        await prepareInvoicePrint(current);
        if (controller.signal.aborted || !current.isConnected) return;
        current.setAttribute('data-note-print', '');
        try { window.print(); } finally { current.removeAttribute('data-note-print'); }
        return;
      }
      setRow(receipt);
      if (action === 'latest' || action === 'save') setLatest(receipt.version);
      if (action === 'save') { setNote(''); setReason(''); }
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (action === 'latest' && cause instanceof ApiClientError && cause.code === 'INVOICE_DOCUMENT_NOT_FOUND') {
        setRow(null); setLatest(0);
      } else {
        setRow(undefined);
        setError(cause instanceof ApiClientError && cause.code === 'AUTH_REAUTHENTICATION_REQUIRED'
          ? cause.message : 'نتیجه تأیید نشد. پیش از ادامه آخرین نسخه را بازخوانی و بررسی کنید.');
      }
    } finally {
      active.current = null;
      setBusy(false);
    }
  }

  return <Paper sx={{ p: 2 }}><Stack spacing={2}>
    <Typography variant="h6">اصلاح یادداشت خصوصی</Typography>
    <Button disabled={busy} onClick={() => void command('latest')}>بازخوانی آخرین اصلاحیه</Button>
    {error && <Alert severity="error">{error}</Alert>}
    {row === null && <Typography>هنوز اصلاحیه‌ای ثبت نشده است.</Typography>}
    {row && <>
      <Stack component="article" ref={sheet} className={styles.correction} spacing={1} dir="rtl">
        <Typography variant="h6">اصلاحیه خصوصی {row.number}</Typography>
        <Typography>فاکتور اصلی {number} — نسخهٔ {row.version} — {new Date(row.issuedAt).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })}</Typography>
        <Typography>یادداشت ثبت‌شده: {row.note}</Typography>
        <Typography>دلیل اصلاح: {row.reason}</Typography>
        <Typography>تغییر مبلغ فاکتور صفر ریال است. این سند فقط برای استفادهٔ داخلی است.</Typography>
      </Stack>
      <Stack direction="row" flexWrap="wrap">
        <Button disabled={busy || row.version <= 1} onClick={() => void command(row.version - 1)}>نسخهٔ قبلی</Button>
        <Button disabled={busy || row.version >= latest} onClick={() => void command(row.version + 1)}>نسخهٔ بعدی</Button>
        <Button disabled={busy} onClick={() => void command('print')}>چاپ یا ذخیرهٔ PDF اصلاحیه</Button>
      </Stack>
    </>}
    {row !== undefined && (row?.version ?? 0) === latest && <>
      <TextField multiline label="یادداشت جایگزین" value={note} disabled={busy} onChange={e => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 500 } }} />
      <TextField label="دلیل اصلاح" value={reason} disabled={busy} onChange={e => setReason(e.target.value)} slotProps={{ htmlInput: { maxLength: 500 } }} />
      <Typography>ثبت نهایی قابل ویرایش نیست و مبلغ و اصل فاکتور را تغییر نمی‌دهد.</Typography>
      <Button disabled={busy || !note.trim() || !reason.trim() || note.trim() === row?.note} onClick={() => void command('save')}>ثبت نهایی اصلاحیه</Button>
    </>}
  </Stack></Paper>;
}
