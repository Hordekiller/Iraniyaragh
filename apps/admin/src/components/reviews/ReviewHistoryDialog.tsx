import { useEffect, useState } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, List, ListItem, ListItemText, Typography } from '@mui/material';
import type { ReviewHistoryItem } from '@iranyaragh/contracts';
import { reviewHistory } from '@/lib/reviews/review-api';

const labels: Record<string, string> = {
  'review.created': 'ثبت نظر',
  'review.admin_created': 'ثبت نظر در مدیریت',
  'review.edited': 'ویرایش توسط مشتری',
  'review.admin_edited': 'ویرایش در مدیریت',
  'review.approve': 'تأیید و انتشار',
  'review.reject': 'رد نظر',
  'review.hide': 'خارج کردن از انتشار',
  'review.replied': 'ثبت پاسخ',
  'review.reply_removed': 'حذف پاسخ',
  'review.purchase_verification_changed': 'تغییر وضعیت تأیید خرید',
};

export function ReviewHistoryDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<ReviewHistoryItem[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setItems(null); setHasMore(false); setFailed(false);
    reviewHistory(id, page, controller.signal).then(result => {
      if (!controller.signal.aborted) { setItems(result.items); setHasMore(result.hasMore); }
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [id, page]);

  return <Dialog open onClose={onClose} fullWidth maxWidth="sm">
    <DialogTitle>تاریخچهٔ تغییرات</DialogTitle>
    <DialogContent>
      {failed ? <Alert severity="error">تاریخچه دریافت نشد.</Alert> : !items ? <Typography role="status">در حال دریافت…</Typography>
        : items.length ? <List>{items.map(item => <ListItem key={item.id} disableGutters>
          <ListItemText primary={labels[item.action] ?? item.action}
            secondary={[item.actorName, new Date(item.createdAt).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })].filter(Boolean).join(' · ')} />
        </ListItem>)}</List> : <Typography>رویدادی ثبت نشده است.</Typography>}
    </DialogContent>
    <DialogActions>
      <Button onClick={() => setPage(value => value - 1)} disabled={page === 1}>قبلی</Button>
      <Button onClick={() => setPage(value => value + 1)} disabled={!hasMore}>بعدی</Button>
      <Button onClick={onClose}>بستن</Button>
    </DialogActions>
  </Dialog>;
}
