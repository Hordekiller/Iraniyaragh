/** SMS.ir message IDs are positive signed Int64 values. Never round a JSON number. */
export function canonicalSmsIrMessageId(value: unknown): string | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? String(value) : null;
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,18}$/u.test(value)) return null;
  return value.length < 19 || value <= '9223372036854775807' ? value : null;
}
