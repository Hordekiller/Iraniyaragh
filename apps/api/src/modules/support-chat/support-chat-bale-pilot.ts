const ownerHandle = 'iraniyaragh_bot';
export function isOwnerSupportBot(handle: string) {
  return handle.toLowerCase() === ownerHandle;
}

export function allowedSupportPilotHandle(handle: string, env: NodeJS.ProcessEnv = process.env) {
  return /^[A-Za-z0-9_]{5,64}$/.test(handle) &&
    (!isOwnerSupportBot(handle) || (env.NODE_ENV === 'staging' &&
      env.SUPPORT_CHAT_STAGING_RUNNER === 'true' && env.SUPPORT_CHAT_STAGING_ALLOW_OWNER_BOT === 'true'));
}

export function requireExclusiveOwnerPilot(handle: string, env: NodeJS.ProcessEnv = process.env) {
  if (isOwnerSupportBot(handle) &&
    (!allowedSupportPilotHandle(handle, env) || env.SUPPORT_CHAT_STAGING_OWNER_BOT_EXCLUSIVE !== 'true')) {
    throw new Error('The confirmed bot requires separate approval for exclusive polling.');
  }
}
