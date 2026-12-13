import type { ApiSuccess } from './api';

export type DeliveryDestination = { version: number; provinceId: string; cityId: string };
export type ShippingGeographyRule = {
  version: number;
  includeProvinceIds: string[];
  includeCityIds: string[];
  excludeProvinceIds: string[];
  excludeCityIds: string[];
};

export type DeliveryCity = { id: string; name: string; county?: string };
export type DeliveryProvince = { id: string; code: string; name: string; cities: DeliveryCity[] };
export type DeliveryGeography = { version: number; provinces: DeliveryProvince[] };
export type DeliveryGeographyUpdate = {
  expectedVersion: number;
  sourceUrl: string;
  provinces: DeliveryProvince[];
};
export type DeliveryGeographyAdmin = DeliveryGeography & { sourceUrl: string | null };
export type DeliveryGeographyResponse = ApiSuccess<DeliveryGeography>;
export type DeliveryGeographyAdminResponse = ApiSuccess<DeliveryGeographyAdmin>;
