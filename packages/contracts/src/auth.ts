import type { ApiSuccess } from './api';

export type CustomerOtpClient = 'CUSTOMER_WEB' | 'CUSTOMER_NATIVE_ANDROID';
export type AuthClient = CustomerOtpClient | 'ADMIN_WEB';
export type AuthenticationLevel = 'CUSTOMER_OTP' | 'STAFF_MFA';

export type AuthPrincipal = {
  userId: string;
  sessionId: string;
  authenticationLevel: AuthenticationLevel;
  permissions: string[];
  authenticatedAt: string;
  accessExpiresAt: string;
};

export type AccessTokenData = {
  accessToken: string;
  tokenType: 'Bearer';
  expiresInSeconds: 600;
  principal: AuthPrincipal;
};

export type AccessTokenResponse = ApiSuccess<AccessTokenData>;

export type NativeSessionData = AccessTokenData & {
  refreshToken: string;
  refreshExpiresAt: string;
};

export type NativeSessionResponse = ApiSuccess<NativeSessionData>;

export type NativeRefreshRequest = {
  refreshToken: string;
  instanceId: string;
};

export type NativeLogoutRequest = NativeRefreshRequest;

export type CustomerOtpRequest = {
  mobile: string;
  client: CustomerOtpClient;
  instanceId?: string;
};

export type CustomerOtpChallenge = {
  challengeId: string;
  expiresInSeconds: 300;
  resendAfterSeconds: 60;
  /** Absent only on older servers; ambiguous sends never imply provider acceptance. */
  deliveryStatus?: 'accepted' | 'unknown_result';
};

export type CustomerOtpChallengeResponse = ApiSuccess<CustomerOtpChallenge>;

export type CustomerOtpVerifyRequest = {
  challengeId: string;
  code: string;
  deviceName?: string;
  client?: CustomerOtpClient;
  instanceId?: string;
};

export type StaffPasswordRequest = {
  identifier: string;
  password: string;
  deviceName?: string;
};

/** `POST /auth/v1/staff/password/change`: STAFF_MFA + fresh auth; verifies the current password and revokes other session families. */
export type StaffPasswordChangeRequest = {
  currentPassword: string;
  newPassword: string;
};

export type StaffMfaChallenge = {
  challengeToken: string;
  next: 'TOTP';
  expiresInSeconds: 300;
};

export type StaffMfaChallengeResponse = ApiSuccess<StaffMfaChallenge>;

export type StaffTotpVerifyRequest = {
  challengeToken: string;
  code: string;
};

export type StaffRecoveryVerifyRequest = {
  challengeToken: string;
  code: string;
};

export type StaffRecoveryCodesResponse = ApiSuccess<{ recoveryCodes: string[] }>;

export type StaffTotpEnrollmentResponse = ApiSuccess<{
  secret: string;
  provisioningUri: string;
  expiresInSeconds: 300;
}>;

export type SessionSummary = {
  sessionId: string;
  current: boolean;
  deviceName: string | null;
  authenticationLevel: AuthenticationLevel;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string;
};

export type SessionListResponse = ApiSuccess<{ sessions: SessionSummary[] }>;

export type CurrentPrincipalResponse = ApiSuccess<{ principal: AuthPrincipal }>;

export type EmptyResponse = ApiSuccess<Record<string, never>>;
