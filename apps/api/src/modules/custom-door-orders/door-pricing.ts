import { validateDoorManufacturing } from "./door-manufacturing";
import {
  BadRequestException,
  UnprocessableEntityException,
} from "@nestjs/common";
import type {
  DoorBillingMinimum,
  DoorItemInput,
  DoorMaterial,
  DoorModel,
  DoorPricingComponent,
  DoorProfileColorPricing,
  DoorProfileColorPrice,
  DoorQuoteSnapshot,
} from "@iranyaragh/contracts";

export const MAX_DOOR_MONEY = 9223372036854775807n;
const legacyMinimum = { widthMm: 500, heightMm: 1000 };
export function effectiveMinimum(value: DoorBillingMinimum = legacyMinimum) {
  if (!value || Object.keys(value).length !== 2 ||
      ![value.widthMm, value.heightMm].every(v => Number.isInteger(v) && v >= 1 && v <= 2147483647))
    throw new BadRequestException("حداقل ابعاد محاسبه قیمت نامعتبر است.");
  return { widthMm: value.widthMm, heightMm: value.heightMm };
}
function area(w: bigint, h: bigint, minimum: DoorBillingMinimum) {
  const width = BigInt(minimum.widthMm), height = BigInt(minimum.heightMm);
  return (w < width ? width : w) * (h < height ? height : h);
}
export function doorMoney(value: string): bigint {
  if (
    typeof value !== "string" ||
    !/^(0|[1-9][0-9]{0,18})$/.test(value) ||
    BigInt(value) > MAX_DOOR_MONEY
  )
    throw new BadRequestException("مبلغ باید عدد صحیح ریالی معتبر باشد.");
  return BigInt(value);
}
const PROFILE_COLORS = ["BLACK", "WHITE", "GOLD", "BRONZE"] as const;
export function validateProfileColorPricing(value: DoorProfileColorPricing | undefined) {
  if (value === undefined) return;
  if (!value || typeof value !== "object" || Object.keys(value).length !== 2 ||
      !["PER_DOOR", "PER_PROFILE_METER"].includes(value.basis) ||
      !value.rates || typeof value.rates !== "object" || Object.keys(value.rates).length !== PROFILE_COLORS.length ||
      PROFILE_COLORS.some(color => !Object.prototype.hasOwnProperty.call(value.rates, color)))
    throw new BadRequestException("تعرفه رنگ پروفیل نامعتبر است.");
  for (const color of PROFILE_COLORS) if (value.rates[color] !== null) doorMoney(value.rates[color]);
}
export function checkedMoney(value: bigint): bigint {
  if (value < 0n || value > MAX_DOOR_MONEY)
    throw new UnprocessableEntityException(
      "مبلغ محاسبه‌شده خارج از دامنه مجاز است.",
    );
  return value;
}
export function ceilDiv(n: bigint, d: bigint): bigint {
  if (n < 0n || d <= 0n)
    throw new BadRequestException("قاعده محاسبه نامعتبر است.");
  return (n + d - 1n) / d;
}
function measured(
  item: DoorItemInput,
  rule: DoorPricingComponent,
  unit: DoorMaterial["configuration"]["unit"],
  minimum = legacyMinimum,
) {
  const w = BigInt(item.widthMm - rule.widthDeductionMm),
    h = BigInt(item.heightMm - rule.heightDeductionMm);
  if (w <= 0n || h <= 0n)
    throw new UnprocessableEntityException(
      "ابعاد برش با قاعده مدل سازگار نیست.",
    );
  const expected =
    rule.basis === "AREA" ? "M2" : rule.basis === "FIXED" ? "EACH" : "M";
  if (unit !== expected)
    throw new UnprocessableEntityException(
      "واحد تعرفه با قاعده مدل سازگار نیست.",
    );
  let n =
    rule.basis === "AREA"
      ? area(w, h, minimum)
      : rule.basis === "PERIMETER"
        ? 2n * (w + h)
        : rule.basis === "WIDTH"
          ? w
          : rule.basis === "HEIGHT"
            ? h
            : 1n;
  let d =
    rule.basis === "AREA" ? 1000000n : rule.basis === "FIXED" ? 1n : 1000n;
  n *= BigInt(rule.multiplier) * BigInt(10000 + rule.wasteBps);
  d *= BigInt(rule.divisor) * 10000n;
  if (!/^(0|[1-9][0-9]{0,12})(\.[0-9]{1,6})?$/.test(rule.minimumQuantity))
    throw new BadRequestException(
      "حداقل مقدار باید عدد اعشاری دقیق و مثبت باشد.",
    );
  const [whole, fraction = ""] = rule.minimumQuantity.split(".");
  const minimumD = 10n ** BigInt(fraction.length);
  const minimumN = BigInt(whole) * minimumD + BigInt(fraction || "0");
  if (n * minimumD < minimumN * d) {
    n = minimumN;
    d = minimumD;
  }
  return { n, d };
}

/** No evaluation of user expressions and no floating-point money or areas. */
export function priceDoors(
  items: DoorItemInput[],
  models: DoorModel[],
  materials: DoorMaterial[],
  now = new Date(),
): DoorQuoteSnapshot {
  if (!items.length || items.length > 50)
    throw new BadRequestException("یک تا پنجاه ردیف درب مجاز است.");
  const reasons: string[] = [];
  const materialMap = new Map(materials.map((m) => [m.id, m]));
  let calculated = 0n;
  let complete = true;
  const lines = items.map((item, index) => {
    validateDoorManufacturing(item);
    for (const value of [item.widthMm, item.heightMm, item.quantity])
      if (!Number.isSafeInteger(value) || value <= 0 || value > 2147483647)
        throw new BadRequestException(
          "ابعاد و تعداد باید عدد صحیح مثبت باشند.",
        );
    if (item.quantity > 1000)
      throw new BadRequestException("حداکثر تعداد هر ردیف هزار است.");
    const model = models.find((m) => m.id === item.modelId && m.active);
    if (!model)
      throw new UnprocessableEntityException("مدل فعال و معتبر انتخاب کنید.");
    const cfg = model.configuration;
    const billingMinimum = effectiveMinimum(cfg.billingMinimum);
    const prefix = `ردیف ${index + 1}: `;
    if (!cfg.technical)
      reasons.push(prefix + "قواعد فنی مدل نیازمند تکمیل و تأیید است.");
    else if (
      item.widthMm < cfg.technical.minWidthMm ||
      item.widthMm > cfg.technical.maxWidthMm ||
      item.heightMm < cfg.technical.minHeightMm ||
      item.heightMm > cfg.technical.maxHeightMm
    )
      reasons.push(
        prefix + "ابعاد نیازمند تأیید فنی خارج از محدوده ثبت‌شده است.",
      );
    if (cfg.manualApproval)
      reasons.push(prefix + "تأیید مدیر برای این مدل الزامی است.");
    const selected = new Map(
      item.selections.map((s) => [s.slot, s.materialId]),
    );
    if (
      selected.size !== item.selections.length ||
      item.selections.some(
        (s) => !cfg.slots.some((slot) => slot.key === s.slot),
      )
    )
      throw new UnprocessableEntityException(
        "گزینه تکراری یا ناشناخته ارسال شده است.",
      );
    const chosen: DoorMaterial[] = [];
    for (const slot of cfg.slots) {
      const id = selected.get(slot.key);
      if (!id && !slot.required) continue;
      const material = id ? materialMap.get(id) : null;
      if (!id || !slot.materialIds.includes(id) || !material?.active)
        throw new UnprocessableEntityException(
          `گزینه معتبر برای ${slot.title} انتخاب کنید.`,
        );
      chosen.push(material);
    }
    for (const rule of cfg.incompatible)
      if (rule.materialIds.every((id) => chosen.some((m) => m.id === id)))
        throw new UnprocessableEntityException(rule.reason);
    let unit = 0n;
    let lineComplete = true;
    if (!cfg.components.length || !cfg.labor) {
      reasons.push(prefix + "فرمول یا اجرت کامل نیست.");
      lineComplete = false;
    }
    const parts: DoorQuoteSnapshot["lines"][number]["parts"] = [];
    const colorPricing = cfg.profileColorPricing;
    validateProfileColorPricing(colorPricing);
    const color = item.manufacturing?.profileColor;
    const colorRequired = colorPricing !== undefined || color !== undefined || chosen.some(material => material.category === "PROFILE");
    const colorRate = color && colorPricing ? colorPricing.rates[color] : null;
    let colorAmount = 0n;
    let colorComplete = true;
    let profileMeters = false;
    for (const component of cfg.components) {
      const id = selected.get(component.slot);
      if (!id) continue;
      const material = materialMap.get(id)!;
      const { n, d } = measured(item, component, material.configuration.unit);
      // Requirement snapshots retain their original quantity semantics.
      const billed = component.basis === "AREA" && cfg.billingMinimum
        ? measured(item, component, material.configuration.unit, billingMinimum)
        : { n, d };
      // A color surcharge is a price adjustment, never an invented material or
      // inventory requirement. Use the same charged profile quantity as the base tariff.
      if (material.category === "PROFILE" && colorPricing?.basis === "PER_PROFILE_METER" && colorRate !== null && colorRate !== "0") {
        if (material.configuration.unit !== "M") colorComplete = false;
        else {
          profileMeters = true;
          colorAmount = checkedMoney(colorAmount + ceilDiv(billed.n * doorMoney(colorRate), billed.d));
        }
      }
      const rate = material.configuration.rate;
      const expired =
        material.configuration.validUntil !== null &&
        new Date(material.configuration.validUntil) <= now;
      const amount =
        rate === null || expired
          ? null
          : checkedMoney(
              ceilDiv(billed.n * doorMoney(rate), billed.d) +
                doorMoney(material.configuration.processingFee),
            );
      if (amount === null) {
        reasons.push(prefix + `تعرفه ${material.title} موجود یا معتبر نیست.`);
        lineComplete = false;
      } else unit += amount;
      parts.push({
        title: material.title,
        amount: amount?.toString() ?? null,
        quantityNumerator: (n * BigInt(item.quantity)).toString(),
        quantityDenominator: d.toString(),
        materialId: material.id,
        variantId: material.variantId,
        unit: material.configuration.unit,
        stockUnit: material.configuration.stockUnit,
      });
    }
    // Each selected slot needs its own rule. The same material can be used
    // in multiple slots; a priced part for one slot cannot cover another.
    for (const slot of cfg.slots) {
      if (
        selected.has(slot.key) &&
        !cfg.components.some((component) => component.slot === slot.key)
      ) {
        reasons.push(prefix + `قاعده محاسبه ${slot.title} تعیین نشده است.`);
        lineComplete = false;
        if (colorPricing?.basis === "PER_PROFILE_METER" && materialMap.get(selected.get(slot.key)!)?.category === "PROFILE")
          colorComplete = false;
      }
    }
    let profileColorPrice: DoorProfileColorPrice | undefined;
    if (colorRequired) {
      if (!color || !colorPricing || colorRate === null) {
        reasons.push(prefix + "رنگ پروفیل یا تعرفه مصوب آن نیازمند تعیین و تأیید مدیر است.");
        lineComplete = false;
        colorComplete = false;
      } else if (colorPricing.basis === "PER_PROFILE_METER" && colorRate !== "0" && (!profileMeters || !colorComplete)) {
        reasons.push(prefix + "تعرفه متری رنگ پروفیل به اجزای پروفیل با واحد متر نیاز دارد.");
        lineComplete = false;
        colorComplete = false;
      } else {
        if (colorPricing.basis === "PER_DOOR") colorAmount = doorMoney(colorRate);
        if (colorRate === "0") colorComplete = true;
        unit = checkedMoney(unit + colorAmount);
      }
      if (color && colorPricing)
        profileColorPrice = { color, basis: colorPricing.basis, rate: colorRate, amount: colorComplete ? colorAmount.toString() : null };
    }
    if (cfg.labor)
      unit +=
        doorMoney(cfg.labor.fixed) +
        ceilDiv(
          area(BigInt(item.widthMm), BigInt(item.heightMm), billingMinimum) *
            doorMoney(cfg.labor.perSquareMeter),
          1000000n,
        );
    for (const extra of cfg.additional) unit += doorMoney(extra.amount);
    unit += ceilDiv(unit * BigInt(cfg.taxBps), 10000n);
    const discount = doorMoney(cfg.discount);
    if (discount > unit) {
      // An incomplete quote cannot establish whether the final discount is excessive.
      if (lineComplete)
        throw new UnprocessableEntityException("تخفیف از مبلغ ردیف بیشتر است.");
    } else unit -= discount;
    if (unit < doorMoney(cfg.minimumTotal)) unit = doorMoney(cfg.minimumTotal);
    checkedMoney(unit);
    const total = checkedMoney(unit * BigInt(item.quantity));
    if (lineComplete) calculated = checkedMoney(calculated + total);
    else complete = false;
    return {
      item: index,
      title: model.title,
      ...(item.manufacturing
        ? { manufacturing: structuredClone(item.manufacturing) }
        : {}),
      quantity: item.quantity,
      widthMm: item.widthMm,
      heightMm: item.heightMm,
      billingMinimum,
      ...(profileColorPrice ? { profileColorPrice } : {}),
      unitTotal: lineComplete ? unit.toString() : null,
      total: lineComplete ? total.toString() : null,
      parts,
      model,
      materials: chosen,
    };
  });
  // A zero estimate is not an approved payable quote.
  if (complete && calculated === 0n)
    reasons.push("مبلغ نهایی سفارش باید مثبت و مورد تأیید مدیر باشد.");
  const approved = complete && calculated > 0n && reasons.length === 0;
  return {
    currency: "IRR",
    lines,
    reasons,
    calculatedTotal: complete ? calculated.toString() : null,
    total: approved ? calculated.toString() : null,
    adjustments: [],
    approvalReason: null,
  };
}

/** A door sale document is a proforma until the current quote is accepted and
 * net verified payments equal its total exactly. */
export function doorInvoiceState(
  door: { customerAcceptedQuoteVersion: number | null },
  quote: { version: number; total: bigint },
  payments: { status: string; amount: bigint; refundedAmount: bigint }[],
) {
  const paid = doorPaid(payments);
  const status =
    paid === 0n
      ? ("UNPAID" as const)
      : paid < quote.total
        ? ("PARTIALLY_PAID" as const)
        : paid === quote.total
          ? ("FULLY_PAID" as const)
          : ("OVERPAID" as const);
  const customerAccepted = door.customerAcceptedQuoteVersion === quote.version;
  return {
    status,
    customerAccepted,
    finalInvoiceAllowed: customerAccepted && status === "FULLY_PAID",
  };
}

/** Historical rows may carry deposit terms; they stay stored but are never served. */
export function withoutLegacyDeposit<T extends object>(value: T): T {
  const copy = { ...value } as Record<string, unknown>;
  delete copy.deposit;
  delete copy.depositPolicy;
  return copy as T;
}

export function doorPaid(
  payments: { status: string; amount: bigint; refundedAmount: bigint }[],
): bigint {
  return payments.reduce(
    (n, p) =>
      n +
      (["PAID", "PARTIALLY_REFUNDED", "REFUNDED"].includes(p.status)
        ? p.amount - p.refundedAmount
        : 0n),
    0n,
  );
}
