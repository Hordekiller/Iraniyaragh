const liveGates = ['SUPPORT_CHAT_ENABLED', 'SUPPORT_CHAT_BALE_OUTBOX_ENABLED', 'SUPPORT_CHAT_LAUNCHER_COMMISSIONED'];

export function supportChatAvailable(env: NodeJS.ProcessEnv = process.env) {
  return env.NODE_ENV === 'production' && liveGates.every(flag => env[flag] === 'true');
}
