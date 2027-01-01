import { describe, expect, it } from "vitest";
import { doorPaid, priceDoors } from "./door-pricing";
import { assertDoorTransition, DOOR_STATUSES } from "./door-state";
import { DOOR_STATUSES as CONTRACT_DOOR_STATUSES } from "@iranyaragh/contracts";
import { DoorModelConfigurationDto, DoorOrderDto, normalizeDoorDigits } from "./door.dto";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";

import { pricingFixture } from "./door.test-fixtures";
describe("Custom door pricing (integer IRR / rational measurement)", () => {
  it("prices real cut area, profile perimeter, hardware and both labor terms", () => {
    const f = pricingFixture();
    const q = priceDoors([f.item], f.models, f.materials);
    expect(q.lines[0].parts.map((p) => p.amount)).toEqual([
      "5001",
      "6000",
      "6000",
    ]);
    expect(q.total).toBe("19001");
    expect(q).not.toHaveProperty("deposit");
    expect(q).not.toHaveProperty("depositPolicy");
  });
  it("prices configured mirror and profile alternatives without repricing prior snapshots", () => {
    const f = pricingFixture();
    const baseline = structuredClone(priceDoors([f.item], f.models, f.materials));
    const mirror = {
      ...f.materials[0], id: "mirror", code: "fixture-mirror",
      title: "TEST ONLY mirror", configuration: {
        ...f.materials[0].configuration, rate: "20002", color: "TEST ONLY bronze",
      },
    };
    const profile = {
      ...f.materials[1], id: "alternate-profile", code: "fixture-alternate-profile",
      title: "TEST ONLY alternate profile", configuration: {
        ...f.materials[1].configuration, rate: "3000", color: "TEST ONLY gold",
      },
    };
    f.materials.push(mirror, profile);
    f.cfg.slots[0].materialIds.push(mirror.id);
    f.cfg.slots[1].materialIds.push(profile.id);
    const selection = (slot: string, materialId: string) => ({
      ...f.item,
      selections: f.item.selections.map((s) => s.slot === slot ? { slot, materialId } : s),
    });
    expect(priceDoors([selection("glass", mirror.id)], f.models, f.materials).total).toBe("24001");
    expect(priceDoors([selection("profile", profile.id)], f.models, f.materials).total).toBe("22001");
    const both = selection("glass", mirror.id);
    both.selections = both.selections.map((s) =>
      s.slot === "profile" ? { slot: s.slot, materialId: profile.id } : s,
    );
    const updated = priceDoors([both], f.models, f.materials);
    expect(updated.total).toBe("27001");
    expect(updated.lines[0].parts.map((part) => part.amount)).toEqual(["10001", "9000", "6000"]);
    expect(updated.lines[0]).toMatchObject({ widthMm: f.item.widthMm, heightMm: f.item.heightMm });
    expect(baseline.total).toBe("19001");
    expect(baseline.lines[0].materials.map((material) => material.id)).toEqual(["glass", "profile", "hinge"]);
  });
  it("prices explicit color surcharges per door and per measured profile meter, preserving physical BOM and prior quotes", () => {
    const f = pricingFixture();
    const baseline = structuredClone(priceDoors([f.item], f.models, f.materials));
    const rates = { BLACK: "0", WHITE: "150", GOLD: "500", BRONZE: null };
    f.cfg.profileColorPricing = { basis: "PER_DOOR", rates };
    const pick = (profileColor: "BLACK" | "WHITE" | "GOLD" | "BRONZE") => ({ ...f.item, manufacturing: { ...f.item.manufacturing!, profileColor } });
    expect(priceDoors([pick("BLACK")], f.models, f.materials).total).toBe("19001");
    expect(priceDoors([pick("WHITE")], f.models, f.materials).total).toBe("19151");
    const fixed = priceDoors([{ ...pick("GOLD"), quantity: 2 }], f.models, f.materials);
    expect(fixed.total).toBe("39002");
    expect(fixed.lines[0].profileColorPrice).toEqual({ color: "GOLD", basis: "PER_DOOR", rate: "500", amount: "500" });
    f.cfg.profileColorPricing.basis = "PER_PROFILE_METER";
    const meter = priceDoors([pick("GOLD")], f.models, f.materials);
    expect(meter.total).toBe("20501");
    expect(meter.lines[0].parts).toEqual(baseline.lines[0].parts);
    expect(meter.lines[0].profileColorPrice?.amount).toBe("1500");
    f.cfg.components[1].wasteBps = 1000;
    f.cfg.taxBps = 1000;
    f.cfg.discount = "100";
    const changed = priceDoors([pick("GOLD")], f.models, f.materials);
    expect(changed.lines[0].profileColorPrice?.amount).toBe("1650");
    expect(changed.total).toBe("23277");
    expect(baseline.total).toBe("19001");
    expect(baseline.lines[0].profileColorPrice?.amount).toBe("0");
  });
  it("routes unset, omitted, and unusable profile-color tariffs to a manager without treating them as zero", () => {
    const f = pricingFixture();
    f.cfg.profileColorPricing!.rates.BLACK = null;
    let quote = priceDoors([f.item], f.models, f.materials);
    expect(quote.total).toBeNull();
    expect(quote.calculatedTotal).toBeNull();
    expect(quote.lines[0].profileColorPrice?.amount).toBeNull();
    expect(quote.reasons.join(" ")).toContain("تعرفه مصوب");
    f.cfg.discount = "999999";
    expect(priceDoors([f.item], f.models, f.materials).total).toBeNull();
    f.cfg.discount = "0";
    delete f.cfg.profileColorPricing;
    quote = priceDoors([f.item], f.models, f.materials);
    expect(quote.total).toBeNull();
    expect(quote.lines[0].profileColorPrice).toBeUndefined();
    expect(priceDoors([{ ...f.item, manufacturing: undefined }], f.models, f.materials).total).toBeNull();
    f.cfg.profileColorPricing = { basis: "PER_PROFILE_METER", rates: { BLACK: "500", WHITE: null, GOLD: null, BRONZE: null } };
    expect(priceDoors([{ ...f.item, manufacturing: undefined }], f.models, f.materials).total).toBeNull();
    f.materials[1].configuration.unit = "EACH";
    f.cfg.components[1].basis = "FIXED";
    quote = priceDoors([f.item], f.models, f.materials);
    expect(quote.total).toBeNull();
    expect(quote.reasons.join(" ")).toContain("واحد متر");
    f.cfg.slots = f.cfg.slots.filter(slot => slot.key !== "profile");
    f.cfg.components = f.cfg.components.filter(component => component.slot !== "profile");
    f.item.selections = f.item.selections.filter(selection => selection.slot !== "profile");
    expect(priceDoors([f.item], f.models, f.materials).total).toBeNull();
    // Explicit zero is independent of metered quantities; no extra charge is an actual tariff choice.
    f.cfg.profileColorPricing.rates.BLACK = "0";
    expect(priceDoors([f.item], f.models, f.materials).total).toBe("13001");
    // A current client selecting a color must get an explicit rate even on a model without a separately-selected profile.
    delete f.cfg.profileColorPricing;
    expect(priceDoors([f.item], f.models, f.materials).total).toBeNull();
    // Legacy requests without any color or profile requirement remain supported.
    expect(priceDoors([{ ...f.item, manufacturing: undefined }], f.models, f.materials).total).toBe("13001");
  });
  it("rejects corrupt profile-color tariff shape, invalid/negative rates and overflow", async () => {
    const f = pricingFixture();
    const valid = f.cfg.profileColorPricing!;
    for (const value of [null, {}, { ...valid, basis: "BAD" }, { ...valid, rates: null }, { ...valid, rates: { BLACK: "0", WHITE: "0", GOLD: "0", RED: "0" } }, { ...valid, rates: { ...valid.rates, GOLD: "-1" } }, { ...valid, rates: { ...valid.rates, GOLD: "9223372036854775808" } }]) {
      f.cfg.profileColorPricing = value as never;
      expect(() => priceDoors([f.item], f.models, f.materials)).toThrow();
    }
    f.cfg.profileColorPricing = { ...valid, rates: { ...valid.rates, BLACK: "9223372036854775807" } };
    expect(() => priceDoors([f.item], f.models, f.materials)).toThrow();
    f.cfg.profileColorPricing = valid;
    const good = plainToInstance(DoorModelConfigurationDto, f.cfg);
    expect(await validate(good, { whitelist: true, forbidNonWhitelisted: true })).toEqual([]);
    for (const value of [null, {}, { ...valid, rates: { BLACK: "0" } }, { ...valid, rates: { ...valid.rates, GOLD: -1 } }, { ...valid, rates: { ...valid.rates, RED: "0" } }]) {
      const dto = plainToInstance(DoorModelConfigurationDto, { ...f.cfg, profileColorPricing: value });
      expect(await validate(dto, { whitelist: true, forbidNonWhitelisted: true })).not.toEqual([]);
    }
  });
  it("requires a rule for each selected slot even when material IDs repeat", () => {
    const f = pricingFixture();
    f.cfg.slots.push({
      key: "second-glass",
      title: "TEST ONLY second glass",
      materialIds: ["glass"],
      required: true,
    });
    f.item.selections.push({ slot: "second-glass", materialId: "glass" });
    const incomplete = priceDoors([f.item], f.models, f.materials);
    expect(incomplete.total).toBeNull();
    expect(incomplete.calculatedTotal).toBeNull();
    expect(incomplete.reasons.join(" ")).toContain("TEST ONLY second glass");

    f.cfg.components.push({ ...f.cfg.components[0], slot: "second-glass" });
    const complete = priceDoors([f.item], f.models, f.materials);
    expect(complete.total).toBe("24002");
    expect(complete.lines[0].parts.filter((p) => p.materialId === "glass")).toHaveLength(2);
  });
  it("permits explicit zero-rated components on positive quotes but never auto-approves a zero total", () => {
    const f = pricingFixture();
    f.materials[0].configuration.rate = "0";
    expect(priceDoors([f.item], f.models, f.materials).total).toBe("14000");

    f.materials.forEach((material) => {
      material.configuration.rate = "0";
    });
    f.cfg.labor = { fixed: "0", perSquareMeter: "0" };
    const zero = priceDoors([f.item], f.models, f.materials);
    expect(zero.calculatedTotal).toBe("0");
    expect(zero.total).toBeNull();
    expect(zero.reasons.length).toBeGreaterThan(0);
    f.cfg.labor.fixed = "1";
    expect(priceDoors([f.item], f.models, f.materials).total).toBe("1");
  });
  it("prices each undersized dimension at 50 by 100 cm without changing physical dimensions", () => {
    const fixture = pricingFixture();
    fixture.cfg.slots = fixture.cfg.slots.slice(0, 1);
    fixture.cfg.components = fixture.cfg.components.slice(0, 1);
    fixture.cfg.labor = { fixed: "0", perSquareMeter: "0" };
    fixture.materials[0].configuration.rate = "53000000";
    const item = {
      ...fixture.item,
      selections: fixture.item.selections.slice(0, 1),
    };
    for (const [widthMm, heightMm, total] of [
      [400, 900, "26500000"],
      [500, 1000, "26500000"],
      [600, 900, "31800000"],
      [400, 1200, "31800000"],
      [600, 1200, "38160000"],
    ] as const) {
      const quote = priceDoors(
        [{ ...item, widthMm, heightMm }],
        fixture.models,
        fixture.materials,
      );
      expect(quote.total).toBe(total);
      expect(quote.lines[0]).toMatchObject({ widthMm, heightMm });
    }
  });
  it("keeps physical perimeter pricing while flooring area-based labor", () => {
    const fixture = pricingFixture();
    const quote = priceDoors(
      [{ ...fixture.item, widthMm: 400, heightMm: 900 }],
      fixture.models,
      fixture.materials,
    );
    expect(quote.lines[0].parts.map((part) => part.amount)).toEqual([
      "5001",
      "5200",
      "6000",
    ]);
    expect(quote.total).toBe("18201");
  });
  it("requires the full total regardless of legacy model deposit policies", () => {
    const f = pricingFixture();
    const b = structuredClone(f.model);
    b.id = "model-b";
    Object.assign(b.configuration, {
      deposit: { kind: "FIXED", value: "500", minimum: "800" },
    });
    const q = priceDoors(
      [
        { ...f.item, quantity: 2 },
        { ...f.item, modelId: b.id, widthMm: 1000 },
      ],
      [...f.models, b],
      f.materials,
    );
    expect(q.lines.map((l) => l.total)).toEqual(["38002", "27001"]);
    expect(q.total).toBe("65003");
    expect(q).not.toHaveProperty("deposit");
  });
  it("applies cut deductions, waste, minimum area and processing fees", () => {
    const f = pricingFixture();
    f.cfg.components[0] = {
      ...f.cfg.components[0],
      widthDeductionMm: 100,
      heightDeductionMm: 100,
      wasteBps: 1000,
      minimumQuantity: "1",
    };
    f.materials[0].configuration.processingFee = "50";
    const q = priceDoors([f.item], f.models, f.materials);
    expect(q.lines[0].parts[0].amount).toBe("10051");
  });
  it("supports exact fractional minimum billable areas", () => {
    const f = pricingFixture();
    f.cfg.components[0].minimumQuantity = "0.75";
    expect(
      priceDoors([f.item], f.models, f.materials).lines[0].parts[0].amount,
    ).toBe("7501");
  });
  it("supports rational coefficients without double rounding", () => {
    const f = pricingFixture();
    f.cfg.components[0].divisor = 3;
    f.materials[0].configuration.rate = "9007199254740993";
    expect(
      priceDoors([f.item], f.models, f.materials).lines[0].parts[0].amount,
    ).toBe("1501199875790166");
  });
  it("applies taxes, discounts and per-door minimum price", () => {
    const f = pricingFixture();
    f.cfg.taxBps = 1000;
    f.cfg.discount = "100";
    f.cfg.minimumTotal = "30000";
    expect(
      priceDoors([{ ...f.item, quantity: 2 }], f.models, f.materials).total,
    ).toBe("60000");
  });
  it.each(["technical", "labor"] as const)(
    "routes an incomplete %s policy to approval",
    (key) => {
      const f = pricingFixture();
      f.cfg[key] = null;
      const q = priceDoors([f.item], f.models, f.materials);
      expect(q.total).toBeNull();
      expect(q.reasons.length).toBeGreaterThan(0);
    },
  );
  it("routes missing/expired rates and special/out-of-range models to approval", () => {
    const f = pricingFixture();
    f.materials[0].configuration.rate = null;
    expect(
      priceDoors([f.item], f.models, f.materials).calculatedTotal,
    ).toBeNull();
    f.materials[0].configuration.rate = "1000";
    f.materials[0].configuration.validUntil = "2000-01-01T00:00:00Z";
    expect(priceDoors([f.item], f.models, f.materials).total).toBeNull();
    f.materials[0].configuration.validUntil = null;
    f.cfg.manualApproval = true;
    expect(priceDoors([f.item], f.models, f.materials).total).toBeNull();
    f.cfg.manualApproval = false;
    expect(
      priceDoors([{ ...f.item, widthMm: 4000 }], f.models, f.materials).total,
    ).toBeNull();
  });
  it("rejects tampered selections, inactive models, duplicate and incompatible options", () => {
    const f = pricingFixture();
    expect(() =>
      priceDoors(
        [{ ...f.item, selections: [{ slot: "fake", materialId: "glass" }] }],
        f.models,
        f.materials,
      ),
    ).toThrow();
    expect(() =>
      priceDoors(
        [
          {
            ...f.item,
            selections: [...f.item.selections, f.item.selections[0]],
          },
        ],
        f.models,
        f.materials,
      ),
    ).toThrow();
    f.cfg.incompatible = [
      { materialIds: ["glass", "profile"], reason: "TEST INCOMPATIBLE" },
    ];
    expect(() => priceDoors([f.item], f.models, f.materials)).toThrow(
      "TEST INCOMPATIBLE",
    );
    f.model.active = false;
    expect(() => priceDoors([f.item], f.models, f.materials)).toThrow();
  });
  it("rejects non-integer/negative dimensions, unit mismatches and money overflow", () => {
    const f = pricingFixture();
    for (const widthMm of [0, -1, 0.5, Infinity])
      expect(() =>
        priceDoors([{ ...f.item, widthMm }], f.models, f.materials),
      ).toThrow();
    f.materials[0].configuration.unit = "EACH";
    expect(() => priceDoors([f.item], f.models, f.materials)).toThrow();
    f.materials[0].configuration.unit = "M2";
    f.materials[0].configuration.rate = "9223372036854775807";
    expect(() =>
      priceDoors([{ ...f.item, quantity: 1000 }], f.models, f.materials),
    ).toThrow();
  });
  it("holds immutable snapshots when later rates change", () => {
    const f = pricingFixture();
    const q = structuredClone(priceDoors([f.item], f.models, f.materials));
    f.materials[0].configuration.rate = "50000";
    expect(q.total).toBe("19001");
    expect(priceDoors([f.item], f.models, f.materials).total).not.toBe(q.total);
  });
  it("counts only verified net payments after refunds", () => {
    expect(
      doorPaid([
        { status: "PENDING", amount: 100n, refundedAmount: 0n },
        { status: "PARTIALLY_REFUNDED", amount: 200n, refundedAmount: 30n },
      ]),
    ).toBe(170n);
  });
  it("normalizes Persian/Arabic digits at the API boundary and rejects client prices", async () => {
    expect(normalizeDoorDigits("۱۲٣")).toBe(123);
    const f = pricingFixture();
    const dto = plainToInstance(DoorOrderDto, {
      items: [
        {
          ...f.item,
          widthMm: "۵۰۰",
          heightMm: "۱۰۰۰",
          quantity: "۲",
          unitPrice: "1",
        },
      ],
    });
    expect(dto.items[0].widthMm).toBe(500);
    expect(
      await validate(dto, { whitelist: true, forbidNonWhitelisted: true }),
    ).not.toHaveLength(0);
  });
});
describe("Production/financial separation", () => {
  it("keeps the generated runtime enum identical to the shared API contract", () => {
    expect(DOOR_STATUSES).toEqual(CONTRACT_DOOR_STATUSES);
  });
  const context = {
    approved: true,
    accepted: true,
    remaining: 0n,
    technical: true,
    stockReady: true,
    consumed: true,
    delivery: true,
  };
  it("blocks production without technical approval or real stock plan", () => {
    expect(() =>
      assertDoorTransition("APPROVED_FOR_PRODUCTION", "IN_PRODUCTION", {
        ...context,
        technical: false,
      }),
    ).toThrow();
    expect(() =>
      assertDoorTransition("APPROVED_FOR_PRODUCTION", "IN_PRODUCTION", {
        ...context,
        stockReady: false,
      }),
    ).toThrow();
    expect(() =>
      assertDoorTransition(
        "AWAITING_TECHNICAL_APPROVAL",
        "APPROVED_FOR_PRODUCTION",
        { ...context, remaining: 100n },
      ),
    ).toThrow();
  });
  it("blocks production when a historical deposit was paid but the total is outstanding", () => {
    expect(() => assertDoorTransition("AWAITING_TECHNICAL_APPROVAL", "APPROVED_FOR_PRODUCTION", {
      ...context, remaining: 70n,
    })).toThrow("پرداخت کامل");
  });
  it("blocks production while an overpayment is unreconciled", () => {
    expect(() => assertDoorTransition("AWAITING_TECHNICAL_APPROVAL", "APPROVED_FOR_PRODUCTION", {
      ...context, remaining: -1n,
    })).toThrow("پرداخت کامل");
  });
  it("offers no post-delivery settlement stage but still closes legacy rows", () => {
    expect(() => assertDoorTransition("READY_FOR_DELIVERY", "AWAITING_SETTLEMENT", context)).toThrow();
    expect(() => assertDoorTransition("READY_FOR_DELIVERY", "COMPLETED", context)).not.toThrow();
  });
  it("blocks delivery/completion before consumption, settlement or delivery evidence", () => {
    expect(() =>
      assertDoorTransition("IN_PRODUCTION", "QUALITY_CONTROL", {
        ...context,
        consumed: false,
      }),
    ).toThrow();
    expect(() =>
      assertDoorTransition("AWAITING_SETTLEMENT", "COMPLETED", {
        ...context,
        remaining: 1n,
      }),
    ).toThrow();
    expect(() =>
      assertDoorTransition("AWAITING_SETTLEMENT", "COMPLETED", {
        ...context,
        delivery: false,
      }),
    ).toThrow();
    expect(() =>
      assertDoorTransition("IN_PRODUCTION", "CANCELLED", context),
    ).toThrow();
    expect(() =>
      assertDoorTransition("AWAITING_SETTLEMENT", "COMPLETED", context),
    ).not.toThrow();
  });
});

describe("model billing minimum", () => {
  it("uses net cuts for area, raw labor dimensions and unchanged physical requirements", () => {
    const f = pricingFixture();
    f.cfg.components[0].widthDeductionMm = 100;
    f.cfg.components[0].heightDeductionMm = 150;
    const item = { ...f.item, widthMm: 600, heightMm: 1100 };
    const quote = () => priceDoors([item], f.models, f.materials).lines[0];
    const baseline = quote();
    expect(baseline.billingMinimum).toEqual({ widthMm: 500, heightMm: 1000 });
    f.cfg.billingMinimum = { widthMm: 500, heightMm: 1000 };
    expect(quote()).toEqual(baseline);
    f.cfg.billingMinimum = { widthMm: 550, heightMm: 900 };
    const custom = quote();
    expect(custom.parts.map(p => p.amount)).toEqual(["5226", "6800", "6000"]);
    expect(custom.total).toBe("20346");
    expect(custom.parts.map(p => [p.quantityNumerator, p.quantityDenominator])).toEqual(
      baseline.parts.map(p => [p.quantityNumerator, p.quantityDenominator]));
    expect(custom).toMatchObject({ widthMm: 600, heightMm: 1100, billingMinimum: f.cfg.billingMinimum });
    f.cfg.billingMinimum = { widthMm: 700, heightMm: 1200 };
    expect(quote().total).toBe("23881");
    f.cfg.components[0].widthDeductionMm = 600;
    expect(quote).toThrow();
  });
  it.each([null, [], {}, { widthMm: 10 }, ...[-1, 0, 0.5, 2147483648, "500"].map(widthMm => ({ widthMm, heightMm: 1 })),
    {widthMm: 2, heightMm: 1, other: true}])("rejects invalid minima %j", async value => {
    const f = pricingFixture();
    Object.assign(f.cfg, { billingMinimum: value });
    expect(await validate(plainToInstance(DoorModelConfigurationDto, f.cfg), { whitelist: true, forbidNonWhitelisted: true })).not.toHaveLength(0);
    expect(() => priceDoors([f.item], f.models, f.materials)).toThrow();
  });
  it("accepts legacy and explicit models and rejects price overflow", async () => {
    const f = pricingFixture();
    expect(await validate(plainToInstance(DoorModelConfigurationDto, f.cfg))).toEqual([]);
    f.cfg.billingMinimum = { widthMm: 2147483647, heightMm: 2147483647 };
    expect(await validate(plainToInstance(DoorModelConfigurationDto, f.cfg))).toEqual([]);
    f.materials[0].configuration.rate = "9223372036854775807";
    expect(() => priceDoors([f.item], f.models, f.materials)).toThrow();
  });
});
