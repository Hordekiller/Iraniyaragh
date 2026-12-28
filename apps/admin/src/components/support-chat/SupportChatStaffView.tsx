'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Alert, Box, Button, Paper, Stack, TextField, Typography } from '@mui/material';
import { PageHeader } from '@/components/ui/PageHeader';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';
import { getAccessToken } from '@/lib/auth/token-store';
import { PrivateSupportImage } from './PrivateSupportImage';

const base = '/support-chat/admin';
type Thread = { id: string; latestAt: string };
type Contact = { name: string; mobile: string };
type Message = { id: string; content: string; createdAt: string; sender: 'CUSTOMER' | 'OPERATOR'; hasImage?: boolean };

export function SupportChatStaffView() {
  const { user, isRestoring } = useAuth();
  const read = Boolean(user?.permissions.includes('customers.read'));
  const write = Boolean(user?.permissions.includes('customers.manage'));
  if (isRestoring) return <Typography role="status">در حال بررسی نشست…</Typography>;
  if (!read) return <Alert severity="warning">دسترسی به صف پشتیبانی ندارید.</Alert>;
  return <SupportChatQueue key={user?.userId} replyAllowed={write} />;
}

function SupportChatQueue({ replyAllowed }: { replyAllowed: boolean }) {
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [selection, setSelection] = useState<string | null>(null);
  const [reference, setReference] = useState('');
  const validReference = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(reference.trim());
  const [error, setError] = useState('');
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const token = getAccessToken();
    if (token) {
      void apiFetch<{ threads: Thread[] }>(base, { token, signal: controller.signal }).then(({ data }) => {
        if (controller.signal.aborted) return;
        setThreads(data.threads);
        setError('');
      }).catch(() => { if (!controller.signal.aborted) setError('صف در دسترس نیست یا حساب شما مجاز نیست.'); });
    }
    return () => controller.abort();
  }, [revision]);
  return <>
    <PageHeader title="صف پشتیبانی سایت" description="پیام‌ها را فقط در صورت داشتن مجوز پیگیری کنید." />
    {error && <Alert severity="warning">{error}</Alert>}
    <Button onClick={() => refresh(value => value + 1)}>تازه‌سازی صف</Button>
    <Stack component="form" direction={{ xs: 'column', sm: 'row' }} gap={1} onSubmit={(event: FormEvent) => {
      event.preventDefault();
      if (validReference) setSelection(reference.trim());
    }}>
      <TextField label="شناسهٔ گفتگو" value={reference} onChange={event => setReference(event.target.value)}
        slotProps={{ htmlInput: { dir: 'ltr', maxLength: 48 } }} />
      <Button type="submit" disabled={!validReference}>باز کردن گفتگو</Button>
    </Stack>
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems="stretch">
      <Paper variant="outlined" sx={{ p: 2, minWidth: 200 }}>
        {threads?.length === 0 && <Typography>درخواستی ثبت نشده است.</Typography>}
        {threads && threads.length > 0 && <Stack component="ul" sx={{ listStyle: 'none', p: 0 }} aria-label="گفتگوها">
          {threads.map(thread => <li key={thread.id}>
            <Button aria-pressed={thread.id === selection} onClick={() => setSelection(thread.id)}>گفتگو {thread.id.slice(-8)}</Button>
          </li>)}
        </Stack>}
      </Paper>
      {selection && <StaffThread key={selection} id={selection} replyAllowed={replyAllowed} />}
    </Stack>
  </>;
}

function StaffThread({ id, replyAllowed }: { id: string; replyAllowed: boolean }) {
  const path = base + '/' + encodeURIComponent(id);
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [contact, setContact] = useState<Contact | null>(null);
  const [value, setValue] = useState('');
  const [feedback, setFeedback] = useState('');
  const [sending, setSending] = useState(false);
  const [revision, refresh] = useState(0);
  const pending = useRef<{ clientKey: string; content: string } | null>(null);
  const inFlight = useRef(false);
  const writeAbort = useRef<AbortController | null>(null);
  useEffect(() => () => writeAbort.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    const token = getAccessToken();
    if (token) {
      void apiFetch<{ messages: Message[]; contact?: Contact }>(path, { token, signal: controller.signal }).then(({ data }) => {
        if (controller.signal.aborted) return;
        setMessages(data.messages);
        setContact(data.contact ?? null);
        setFeedback('');
      }).catch(() => { if (!controller.signal.aborted) setFeedback('پیام‌ها دریافت نشدند.'); });
    }
    return () => controller.abort();
  }, [path, revision]);
  async function send(event: FormEvent) {
    event.preventDefault();
    const token = getAccessToken();
    const content = value.trim();
    if (!token || !content || !messages || !replyAllowed || inFlight.current) return;
    if (pending.current?.content !== content) pending.current = { clientKey: globalThis.crypto.randomUUID(), content };
    const controller = new AbortController();
    writeAbort.current = controller;
    inFlight.current = true;
    setSending(true);
    try {
      const { data } = await apiFetch<{ message: Message }>(path + '/replies', { method: 'POST', token, body: pending.current, signal: controller.signal });
      if (controller.signal.aborted) return;
      setMessages(previous => previous?.some(message => message.id === data.message.id) ? previous : [...previous ?? [], data.message]);
      pending.current = null;
      setValue('');
      setFeedback('پاسخ در وب‌سایت ثبت شد.');
    } catch { if (!controller.signal.aborted) setFeedback('ثبت پاسخ تأیید نشد. برای همین پیام دوباره تلاش کنید.'); }
    finally { inFlight.current = false; if (!controller.signal.aborted) setSending(false); }
  }
  return <Paper variant="outlined" sx={{ p: 2, flex: 1 }}>
    <Stack direction="row" justifyContent="space-between">
      <Typography component="h2" variant="subtitle1">پیام‌های گفتگو <bdi>{id}</bdi></Typography>
      <Button disabled={sending} onClick={() => refresh(value => value + 1)}>تازه‌سازی پیام‌ها</Button>
    </Stack>
    {contact && <Typography variant="body2">اطلاعات تماس گفتگو: {contact.name}، <bdi>{contact.mobile}</bdi></Typography>}
    <Stack component="ul" spacing={1} aria-label="پیام‌های گفتگو">
      {messages?.map(message => <Box component="li" key={message.id} sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        <strong>{message.sender === 'CUSTOMER' ? 'مشتری: ' : 'پشتیبانی: '}</strong>{message.content}
        {message.hasImage && <PrivateSupportImage load={async () => {
          const token = getAccessToken();
          if (!token) throw Error();
          return (await apiFetch<{ mime: string; imageBase64: string }>(path + '/images/' + encodeURIComponent(message.id), { token })).data;
        }} />}
      </Box>)}
    </Stack>
    {replyAllowed && <Stack component="form" gap={1} onSubmit={send}>
      <TextField multiline label="متن پاسخ" disabled={sending || !messages} slotProps={{ htmlInput: { maxLength: 2000 } }} value={value}
        onChange={event => setValue(event.target.value)} />
      <Button type="submit" variant="contained" disabled={sending || !messages || !value.trim()}>ثبت پاسخ</Button>
    </Stack>}
    <Typography role="status">{feedback}</Typography>
  </Paper>;
}
