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
  reportEnabled?: boolean;
  handsetDelivered?: number;
  handsetNotDelivered?: number;
  carrierPending?: number;
  reportUnknown?: number;
  providerCostCount?: number;
  /** Exact provider decimal, unit and final settlement not independently verified. */
  providerCostTotal?: string | null;
};

export type InboxCampaignInput = Pick<InboxCampaignView, 'title' | 'body' | 'startsAt' | 'endsAt' | 'channel' | 'segment' | 'maxRecipients' | 'budgetIrr'>;

export type InboxCampaignConsent = { enabled: boolean };

export type NewsletterChannel = 'SMS' | 'EMAIL';
export type NewsletterStatus = {
  consentVersion: string;
  channels: { sms: boolean; email: boolean };
};
export type NewsletterPreference = { available: boolean; verified: boolean; enabled: boolean; generation: number };
export type NewsletterWelcomeOffer = {
  status: 'AVAILABLE' | 'ISSUED';
  offerRevision: string;
  code: string | null;
  kind: 'PERCENTAGE' | 'FIXED_CART';
  amountIrr: string | null;
  percentBp: number | null;
  minOrderIrr: string | null;
  maxOrderIrr: string | null;
  maxDiscountIrr: string;
  campaignMaxDiscountIrr: string;
  maxRedemptions: number;
  expiresAt: string;
  firstPurchaseOnly: boolean;
  stackable: boolean;
};
export type NewsletterWelcomeBlocker = 'DISABLED' | 'DISPLAY_NOT_APPROVED' | 'SMS_NOT_READY' |
  'APPROVAL_MISSING' | 'PROMOTION_UNAVAILABLE' | 'PROMOTION_REVISION_CHANGED' |
  'UNSUPPORTED_TERMS' | 'CAPACITY_EXHAUSTED';
export type NewsletterWelcomeReadiness = { ready: boolean; blockingReason: NewsletterWelcomeBlocker | null;
  /** Configuration approval, not confirmation that the provider accepted or delivered an SMS. */
  smsDeliveryReady?: boolean };
export type NewsletterPreferences = {
  consentVersion: string;
  channels: { sms: NewsletterPreference; email: NewsletterPreference };
  welcomeCoupon?: NewsletterWelcomeOffer | null;
  reviewInvitations?: ReviewInvitationPreference;
};
export type ReviewInvitationPreference = {
  consentVersion: string;
  available: boolean;
  enabled: boolean;
  newsletterGeneration: number;
  generation: number;
};
export type ReviewInvitationConsentInput = {
  enabled: boolean;
  consentVersion: string;
  expectedNewsletterGeneration?: number;
  expectedGeneration?: number;
};
export type ReviewInvitationReadiness = {
  ready: boolean;
  blockingReason: 'DISABLED' | 'SMS_NOT_READY' | 'POLICY_NOT_APPROVED' | 'INVALID_CUTOFF' | null;
};
export type NewsletterConsentInput = { channel: NewsletterChannel; enabled: boolean; consentVersion: string; expectedGeneration?: number; expectedWelcomeOfferRevision?: string };
export type NewsletterSmsReadiness = {
  enabled: boolean; production: boolean; providerModeAllowed: boolean; approvedPolicy: boolean;
  keyConfigured: boolean; lineConfigured: boolean;
  missingFields: Array<'NEWSLETTER_SMS_ENABLED' | 'NEWSLETTER_SMS_APPROVED_POLICY_VERSION' | 'NEWSLETTER_SMS_API_KEY' | 'NEWSLETTER_SMS_LINE_NUMBER' | 'NEWSLETTER_SMS_TIMEOUT_MS' | 'NEWSLETTER_SMS_MAX_RECIPIENTS' | 'NEWSLETTER_SMS_MAX_COST_PER_SEND_IRR' | 'NEWSLETTER_SMS_DAILY_MAX_SENDS' | 'NEWSLETTER_SMS_MIN_INTERVAL_HOURS'>;
  blockingReasons: Array<'NOT_PRODUCTION' | 'SMS_PROVIDER_DISABLED' | 'DISABLED' | 'INVALID_CONFIGURATION' | 'POLICY_NOT_APPROVED'>;
};
export type NewsletterAdminStatus = {
  consentVersion: string;
  welcomeCoupon?: NewsletterWelcomeReadiness;
  reviewInvitations?: ReviewInvitationReadiness;
  channels: {
    sms: { available: boolean; subscribed: number; maxRecipients: number | null; maxCostPerSendIrr: number | null; dailyMaxSends: number | null; minIntervalHours: number | null; readiness?: NewsletterSmsReadiness;
      alertReport?: { reportEnabled: boolean; submitted: number; dispatchUnknown: number; dispatchFailed: number;
        handsetDelivered: number; handsetNotDelivered: number; carrierPending: number; reportUnknown: number;
        providerCostCount: number; providerCostTotal: string|null } };
    email: { available: boolean; subscribed: number };
  };
};
