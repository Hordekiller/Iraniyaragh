import { notFound } from 'next/navigation';
import { SupportChatStaffView } from '@/components/support-chat/SupportChatStaffView';

export const dynamic = 'force-dynamic';

export default function SupportChatAdminPage() {
  if (process.env.SUPPORT_CHAT_ADMIN_PREVIEW !== 'true') notFound();
  return <SupportChatStaffView />;
}
