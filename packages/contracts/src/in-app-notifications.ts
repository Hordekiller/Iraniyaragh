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
  channel?: 'IN_APP' | 'SMS';
  segment?: 'ALL' | 'WITH_PREVIOUS_PAID_ORDER' | 'WITHOUT_PREVIOUS_PAID_ORDER';
  maxRecipients?: number | null;
  budgetIrr?: number | null;
  submitted?: number;
  failed?: number;
  unknown?: number;
  suppressed?: number;
};

export type InboxCampaignInput = Pick<InboxCampaignView, 'title' | 'body' | 'startsAt' | 'endsAt' | 'channel' | 'segment' | 'maxRecipients' | 'budgetIrr'>;

export type InboxCampaignConsent = { enabled: boolean };

export type NewsletterChannel = 'SMS' | 'EMAIL';
export type NewsletterStatus = {
  consentVersion: string;
  channels: { sms: boolean; email: boolean };
};
export type NewsletterPreference = { available: boolean; verified: boolean; enabled: boolean; generation: number };
export type NewsletterPreferences = {
  consentVersion: string;
  channels: { sms: NewsletterPreference; email: NewsletterPreference };
};
export type NewsletterConsentInput = { channel: NewsletterChannel; enabled: boolean; consentVersion: string; expectedGeneration?: number };
export type NewsletterAdminStatus = {
  consentVersion: string;
  channels: {
    sms: { available: boolean; subscribed: number; maxRecipients: number | null; maxCostPerSendIrr: number | null; dailyMaxSends: number | null; minIntervalHours: number | null };
    email: { available: boolean; subscribed: number };
  };
};
