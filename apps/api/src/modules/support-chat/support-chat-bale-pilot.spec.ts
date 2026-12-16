import { expect, it } from 'vitest';
import { allowedSupportPilotHandle, requireExclusiveOwnerPilot } from './support-chat-bale-pilot';

const optIn = { NODE_ENV: 'staging', SUPPORT_CHAT_STAGING_RUNNER: 'true', SUPPORT_CHAT_STAGING_ALLOW_OWNER_BOT: 'true' };

it('allows exactly the confirmed owner handle only with extra staging approval; handle is matched case-insensitively', () => {
  expect(allowedSupportPilotHandle('Iraniyaragh_bot', {})).toBe(false);
  expect(allowedSupportPilotHandle('IRANIYARAGH_BOT', optIn)).toBe(true);
  expect(allowedSupportPilotHandle('Iraniyaragh_bot', { ...optIn, NODE_ENV: 'production' })).toBe(false);
  expect(allowedSupportPilotHandle('@Iraniyaragh_bot', optIn)).toBe(false);
  expect(allowedSupportPilotHandle('SyntheticStage_bot', {})).toBe(true);
});

it('pairing approval does not grant exclusive cursor-advancing worker rights', () => {
  expect(() => requireExclusiveOwnerPilot('Iraniyaragh_bot', optIn)).toThrow('exclusive polling');
  expect(() => requireExclusiveOwnerPilot('Iraniyaragh_bot', { ...optIn, SUPPORT_CHAT_STAGING_OWNER_BOT_EXCLUSIVE: 'true' })).not.toThrow();
  expect(() => requireExclusiveOwnerPilot('Iraniyaragh_bot', { SUPPORT_CHAT_STAGING_OWNER_BOT_EXCLUSIVE: 'true' })).toThrow();
});
