import { ConflictException } from "@nestjs/common";
import type { DoorItemInput, DoorQuoteSnapshot } from "@iranyaragh/contracts";

type CoverageItem = { modelId: string; configuration: unknown };
type CoverageRequirement = {
  quoteId: string;
  ordinal: number;
  variantId: string | null;
  materialId: string;
};

function conflict(message: string): never {
  throw new ConflictException({ code: "DOOR_STATE_CONFLICT", message });
}

/** Price approval may replace amounts, never supply missing consumption rules.
 * Validate immutable quote configuration against persisted slot selections. */
export function assertSnapshotCoverage(
  items: readonly CoverageItem[],
  snapshot: DoorQuoteSnapshot,
) {
  if (snapshot.lines.length !== items.length)
    conflict("جزئیات محاسبه سفارش کامل نیست؛ سفارش باید دوباره قیمت‌گذاری شود.");
  for (const [index, item] of items.entries()) {
    const line = snapshot.lines[index];
    const selections = item.configuration as DoorItemInput["selections"];
    if (line.item !== index || line.model.id !== item.modelId)
      conflict("جزئیات محاسبه سفارش کامل نیست؛ سفارش باید دوباره قیمت‌گذاری شود.");
    const expected = new Map<string, number>();
    for (const selection of selections) {
      const rules = line.model.configuration.components.filter(
        (component) => component.slot === selection.slot,
      );
      if (!rules.length)
        conflict(`قاعده مصرف گزینه ${selection.slot} در نسخه قیمت ثبت نشده است؛ پس از تکمیل مدل، سفارش را دوباره ثبت و قیمت‌گذاری کنید.`);
      expected.set(
        selection.materialId,
        (expected.get(selection.materialId) ?? 0) + rules.length,
      );
    }
    for (const [materialId, count] of expected)
      if (line.parts.filter((part) => part.materialId === materialId).length < count)
        conflict("نیازمندی مصرف متریال در نسخه قیمت ناقص است؛ سفارش باید دوباره قیمت‌گذاری شود.");
  }
}

export function assertSnapshotRequirements(
  items: readonly CoverageItem[],
  requirements: readonly CoverageRequirement[],
  quoteId: string,
  snapshot: DoorQuoteSnapshot,
) {
  assertSnapshotCoverage(items, snapshot);
  for (const [ordinal, part] of snapshot.lines.flatMap((line) => line.parts).entries()) {
    if (part.variantId && !requirements.some(
      (requirement) => requirement.quoteId === quoteId &&
        requirement.ordinal === ordinal &&
        requirement.variantId === part.variantId &&
        requirement.materialId === part.materialId,
    ))
      conflict("نیازمندی متریال متصل به انبار در نسخه قیمت ثبت نشده است؛ سفارش نیازمند بررسی مدیر است.");
  }
}
