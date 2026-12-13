import type { DeliveryDestination } from '@iranyaragh/contracts'

const KEY = 'iraniyaragh.delivery.destination'

export function readDeliveryDestination(): DeliveryDestination | undefined {
  try {
    const raw: unknown = JSON.parse(window.sessionStorage.getItem(KEY) ?? 'null')
    if (raw && typeof raw === 'object' && 'version' in raw && typeof raw.version === 'number' &&
      Number.isSafeInteger(raw.version) && raw.version > 0 && 'provinceId' in raw && typeof raw.provinceId === 'string' &&
      'cityId' in raw && typeof raw.cityId === 'string') {
      return { version: raw.version, provinceId: raw.provinceId, cityId: raw.cityId }
    }
  } catch {
    // Estimating delivery remains available when storage is disabled.
  }
}

export function rememberDeliveryDestination(value?: DeliveryDestination) {
  try {
    if (value) window.sessionStorage.setItem(KEY, JSON.stringify(value))
    else window.sessionStorage.removeItem(KEY)
  } catch {
    // The current screen still holds the explicitly selected city.
  }
}
