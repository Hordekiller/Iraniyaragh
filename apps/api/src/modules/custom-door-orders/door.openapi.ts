import { DOOR_GLASS_SAMPLE_KEYS } from "./door-glass-samples";
import type { SchemaObject } from "@nestjs/swagger/dist/interfaces/open-api-spec.interface";
import { DOOR_STATUSES } from "./door-state";
const text: SchemaObject = { type: "string" };
const int: SchemaObject = { type: "integer" };
const bool: SchemaObject = { type: "boolean" };
const money: SchemaObject = {
  type: "string",
  pattern: "^(0|[1-9][0-9]{0,18})$",
  description: "Integer IRR; never a floating-point amount.",
};
const nullable = (schema: SchemaObject): SchemaObject => ({
  ...schema,
  nullable: true,
});
const arr = (items: SchemaObject): SchemaObject => ({ type: "array", items });
const obj = (
  properties: Record<string, SchemaObject>,
  required = Object.keys(properties),
): SchemaObject => ({ type: "object", required, properties });
const ref = (name: string): SchemaObject => ({
  allOf: [{ $ref: `#/components/schemas/${name}` }],
});
const component = obj({
  slot: text,
  basis: {
    type: "string",
    enum: ["AREA", "PERIMETER", "WIDTH", "HEIGHT", "FIXED"],
  },
  multiplier: int,
  divisor: int,
  widthDeductionMm: int,
  heightDeductionMm: int,
  wasteBps: int,
  minimumQuantity: text,
});
const extra = obj({ title: text, amount: money });
const modelConfiguration = obj({
  technical: nullable(
    obj({
      minWidthMm: int,
      maxWidthMm: int,
      minHeightMm: int,
      maxHeightMm: int,
      toleranceMm: int,
    }),
  ),
  manualApproval: bool,
  slots: arr(
    obj({ key: text, title: text, materialIds: arr(text), required: bool }),
  ),
  incompatible: arr(obj({ materialIds: arr(text), reason: text })),
  components: arr(component),
  labor: nullable(obj({ fixed: money, perSquareMeter: money })),
  additional: arr(extra),
  taxBps: int,
  discount: money,
  minimumTotal: money,
});
const dimension: SchemaObject = { type: "integer", minimum: 1, maximum: 2147483647 };
const billingMinimum = obj({ widthMm: dimension, heightMm: dimension });
modelConfiguration.properties!.billingMinimum = billingMinimum;
const profileColorBasis: SchemaObject = { type: "string", enum: ["PER_DOOR", "PER_PROFILE_METER"] };
const profileColors: SchemaObject = { type: "string", enum: ["BLACK", "WHITE", "GOLD", "BRONZE"] };
modelConfiguration.properties!.profileColorPricing = obj({
  basis: profileColorBasis,
  rates: obj({ BLACK: nullable(money), WHITE: nullable(money), GOLD: nullable(money), BRONZE: nullable(money) }),
});
const model = obj({
  id: text,
  code: text,
  title: text,
  type: { type: "string", enum: ["FORMLEX", "DECOFIX"] },
  active: bool,
  version: int,
  configuration: modelConfiguration,
  imageMediaId: nullable(text),
  imageUrl: nullable(text),
});
model.properties!.imageOriginalWidth = nullable(int);
model.properties!.imageOriginalHeight = nullable(int);
const materialConfiguration = obj({
  unit: { type: "string", enum: ["M2", "M", "EACH"] },
  rate: nullable(money),
  validUntil: nullable(text),
  specifications: text,
  color: text,
  thicknessMm: nullable(int),
  processingFee: money,
  stockUnit: nullable({ type: "string", enum: ["PIECE", "MM", "MM2"] }),
});
materialConfiguration.properties!.sampleKey = { type: "string", nullable: true, enum: DOOR_GLASS_SAMPLE_KEYS };
materialConfiguration.properties!.imageMediaId = { type: "string", nullable: true };
const material = obj({
  id: text,
  code: text,
  title: text,
  category: {
    type: "string",
    enum: ["GLASS", "PROFILE", "HARDWARE", "SERVICE"],
  },
  active: bool,
  version: int,
  variantId: nullable(text),
  configuration: materialConfiguration,
});
material.properties!.imageUrl = nullable(text);
material.properties!.imageOriginalWidth = nullable(int);
material.properties!.imageOriginalHeight = nullable(int);
const part = obj({
  title: text,
  amount: nullable(money),
  quantityNumerator: { type: "string", pattern: "^[0-9]+$" },
  quantityDenominator: { type: "string", pattern: "^[1-9][0-9]*$" },
  materialId: text,
  variantId: nullable(text),
  unit: text,
  stockUnit: nullable(text),
});
const manufacturing = obj({
  profileColor: { type: "string", enum: ["BLACK", "WHITE", "GOLD", "BRONZE"] },
  handleModel: { type: "string", enum: ["L", "45"] },
  handleSide: { type: "string", enum: ["RIGHT", "LEFT", "TOP", "BOTTOM"] },
  hingeSide: { type: "string", enum: ["RIGHT", "LEFT", "TOP", "BOTTOM"] },
  drillingMode: { type: "string", enum: ["STANDARD", "CUSTOM"] },
  holes: { type: "array", maxItems: 4, items: obj({ distanceMm: { type: "integer", minimum: 1, description: "Maximum equals this door heightMm; CUSTOM requires four distinct positions, STANDARD requires no holes." }, reference: { type: "string", enum: ["TOP", "BOTTOM"] } }) },
}, ["profileColor", "handleSide", "hingeSide", "drillingMode", "holes"]);
export const doorQuoteSnapshotSchema = obj({
  currency: { type: "string", enum: ["IRR"] },
  lines: arr(
    obj({
      item: int,
      title: text,
      quantity: int,
      widthMm: int,
      heightMm: int,
      unitTotal: nullable(money),
      total: nullable(money),
      parts: arr(part),
      model: ref("DoorModel"),
      materials: arr(ref("DoorMaterial")),
    }),
  ),
  reasons: arr(text),
  calculatedTotal: nullable(money),
  total: nullable(money),
  adjustments: arr(extra),
  approvalReason: nullable(text),
});
const quote = obj({
  id: text,
  version: int,
  approved: bool,
  snapshot: ref("DoorQuoteSnapshot"),
  createdAt: text,
});
const item = obj({
  modelId: text,
  widthMm: int,
  heightMm: int,
  quantity: int,
  selections: arr(obj({ slot: text, materialId: text })),
  notes: text,
});
item.properties!.manufacturing = manufacturing;
const quoteLine = (doorQuoteSnapshotSchema.properties!.lines as SchemaObject).items as SchemaObject;
quoteLine.properties!.manufacturing = manufacturing;
quoteLine.properties!.billingMinimum = billingMinimum;
quoteLine.properties!.profileColorPrice = obj({ color: profileColors, basis: profileColorBasis, rate: nullable(money), amount: nullable(money) });
export const doorOrderSchema = obj({
  id: text,
  commerceVersion: int,
  number: text,
  customerId: text,
  customerLabel: text,
  status: { type: "string", enum: [...DOOR_STATUSES] },
  version: int,
  technicalApproved: bool,
  customerAcceptedQuoteVersion: nullable(int),
  items: arr(item),
  quote,
  quotes: arr(quote),
  paid: money,
  remaining: nullable(money),
  refundableCredit: money,
  financialStatus: {
    type: "string",
    enum: ["UNPRICED", "UNPAID", "PARTIAL", "SETTLED", "CREDIT"],
  },
  payments: arr(
    obj({
      id: text,
      amount: money,
      refunded: money,
      status: text,
      referenceId: nullable(text),
      quoteId: nullable(text),
      createdAt: text,
    }),
  ),
  records: arr(obj({ id: text, action: text, message: text, createdAt: text })),
  requirements: arr(
    obj({
      id: text,
      quoteId: text,
      materialId: text,
      variantId: nullable(text),
      snapshot: part,
      actualStockQuantity: nullable(int),
      reservationId: nullable(text),
      reservationStatus: nullable(text),
      consumedAt: nullable(text),
    }),
  ),
  attachments: arr(obj({ id: text, filename: text, mime: text, bytes: int })),
  delivery: nullable(obj({ recipient: text, address: text, tracking: text })),
  createdAt: text,
});
const envelope = (data: SchemaObject) => obj({ data });
export const doorResponses = {
  catalog: {
    schema: envelope(
      obj({
        models: arr(ref("DoorModel")),
        materials: arr(ref("DoorMaterial")),
        floatingEnabled: bool,
        settingsVersion: int,
      }),
    ),
  },
  visibility: { schema: envelope(obj({ enabled: bool })) },
  preview: { schema: envelope(obj({ quote: ref("DoorQuoteSnapshot") })) },
  order: { schema: envelope(obj({ order: ref("DoorOrder") })) },
  list: {
    schema: envelope(
      obj({
        items: arr(ref("DoorOrder")),
        count: int,
        offset: int,
        limit: int,
      }),
    ),
  },
  report: {
    schema: envelope(
      obj({
        count: int,
        quotedTotal: money,
        paid: money,
        remaining: money,
        statuses: arr(
          obj({
            status: { type: "string", enum: [...DOOR_STATUSES] },
            count: int,
          }),
        ),
      }),
    ),
  },
} as const;

export const doorOpenApiSchemas = {
  DoorModel: model,
  DoorMaterial: material,
  DoorQuoteSnapshot: doorQuoteSnapshotSchema,
  DoorOrder: doorOrderSchema,
};
