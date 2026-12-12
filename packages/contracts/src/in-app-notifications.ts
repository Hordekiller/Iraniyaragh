import type { ApiSuccess } from './api';

export type InAppNotificationAudience = 'CUSTOMER' | 'STAFF';
export type InAppNotification = {
  id: string;
  kind: string;
  title: string;
  body: string;
  /** Same-site path to the related record, or null. */
  href: string | null;
  read: boolean;
  createdAt: string;
};
export type InAppNotificationList = { items: InAppNotification[]; unreadCount: number; nextCursor: string | null };
export type InAppNotificationListResponse = ApiSuccess<InAppNotificationList>;
export type InAppNotificationUnreadResponse = ApiSuccess<{ unreadCount: number }>;

export type CommerceWatchKind = 'STOCK' | 'PRICE';
export type CommerceAlertSettings = {
  version: number;
  stockEnabled: boolean;
  priceEnabled: boolean;
  cartDelayMinutes: number | null;
};
export type CommerceAlertPreferences = {
  enabled: { stock: boolean; price: boolean; cart: boolean };
  cart: boolean;
  watches: Array<{ variantId: string; kind: CommerceWatchKind }>;
};

export type InboxCampaignView = {
  id: string;
  title: string;
  body: string;
  startsAt: string;
  endsAt: string;
  version: number;
  cancelledAt: string | null;
  completedAt: string | null;
  delivered: number;
};

export type InboxCampaignInput = Pick<InboxCampaignView, 'title' | 'body' | 'startsAt' | 'endsAt'>;

export type InboxCampaignConsent = { enabled: boolean };
