import type { SchemaObject } from "@nestjs/swagger/dist/interfaces/open-api-spec.interface";
import { failureError } from "./order-openapi-schemas";

const money: SchemaObject = {
  type: "object",
  required: ["amount", "currency"],
  properties: {
    amount: { type: "string", pattern: "^[0-9]+$" },
    currency: { type: "string", enum: ["IRR"] },
  },
};

const address: SchemaObject = {
  type: "object",
  required: [
    "provinceCode",
    "city",
    "address",
    "postalCode",
    "recipient",
    "mobile",
  ],
  properties: {
    destination: { type: "object", required: ["version", "provinceId", "cityId"], properties: {
      version: { type: "integer", minimum: 1 },
      provinceId: { type: "string", pattern: "^[A-Za-z0-9_-]{1,40}$" },
      cityId: { type: "string", pattern: "^[A-Za-z0-9_-]{1,40}$" },
    } },
    provinceCode: { type: "string", maxLength: 32 },
    city: { type: "string", maxLength: 100 },
    address: { type: "string", maxLength: 500 },
    postalCode: {
      type: "string",
      description: "Ten digits after server normalization.",
    },
    recipient: { type: "string", maxLength: 120 },
    mobile: {
      type: "string",
      description: "Iranian mobile normalized to +989XXXXXXXXX.",
    },
  },
};

const cartLine: SchemaObject = {
  type: "object",
  required: [
    "variantId",
    "quantity",
    "title",
    "sku",
    "unitPrice",
    "lineTotal",
    "available",
  ],
  properties: {
    variantId: { type: "string" },
    quantity: { type: "integer", minimum: 1, maximum: 999999 },
    title: { type: "string" },
    sku: { type: "string" },
    unitPrice: money,
    lineTotal: money,
    available: { type: "integer", minimum: 0 },
  },
};

export const cartPromotion: SchemaObject = {
  type: "object",
  required: ["couponCode", "couponError", "applied", "itemDiscount", "payable"],
  properties: {
    couponCode: { type: "string", nullable: true },
    couponError: {
      type: "object", nullable: true, required: ["code", "message"],
      properties: { code: { type: "string" }, message: { type: "string" } },
    },
    itemDiscount: money,
    payable: money,
    applied: {
      type: "array",
      items: {
        type: "object", required: ["promotionId", "name", "kind", "discount", "shippingDiscount"],
        properties: {
          promotionId: { type: "string" }, name: { type: "string" },
          kind: { type: "string", enum: ["PERCENTAGE", "FIXED_CART", "FIXED_ITEM", "FREE_SHIPPING", "TIERED_UNIT_PRICE", "FIXED_BUNDLE_PRICE"] },
          discount: money, shippingDiscount: money, tradeOnly: { type: "boolean", enum: [true] },
          allocations: {
            type: "array", items: {
              type: "object", required: ["variantId", "discount"],
              properties: { variantId: { type: "string" }, discount: money },
            },
          },
        },
      },
    },
  },
};

export const openApiCartView: SchemaObject = {
  type: "object",
  required: ["id", "version", "lines", "quote", "updatedAt"],
  properties: {
    id: { type: "string", nullable: true },
    version: { type: "integer", minimum: 0 },
    lines: { type: "array", items: cartLine },
    promotion: cartPromotion,
    quote: {
      type: "object",
      required: [
        "subtotal",
        "shipping",
        "total",
        "currency",
        "pricePolicyRevision",
        "quotedAt",
      ],
      properties: {
        subtotal: money,
        shipping: money,
        total: money,
        currency: { type: "string", enum: ["IRR"] },
        pricePolicyRevision: { type: "string" },
        quotedAt: { type: "string", format: "date-time" },
      },
    },
    updatedAt: { type: "string", format: "date-time", nullable: true },
  },
};

const shippingQuote: SchemaObject = {
  type: "object",
  required: [
    "quoteId",
    "method",
    "title",
    "amount",
    "policyRevision",
    "pricePolicyRevision",
    "cartVersion",
    "expiresAt",
  ],
  properties: {
    quoteId: { type: "string" },
    method: { type: "string" },
    title: { type: "string" },
    amount: money,
    promotionDiscount: money,
    tradeItemDiscount: money,
    shippingDiscount: money,
    policyRevision: { type: "string" },
    pricePolicyRevision: { type: "string" },
    cartVersion: { type: "integer", minimum: 1 },
    expiresAt: { type: "string", format: "date-time" },
  },
};

export const openApiCheckout = {
  previewBody: {
    type: "object",
    required: ["address"],
    properties: { address },
  } satisfies SchemaObject,
  createBody: {
    type: "object",
    required: ["address", "shippingQuoteId"],
    properties: {
      address,
      redemptionKey: { type: "string", pattern: "^[a-f0-9]{64}$" },
      shippingQuoteId: { type: "string", maxLength: 128 },
      salesSource: { type: "string", enum: ["TOROB", "EMALLS", "ANDROID_APP"] },
    },
  } satisfies SchemaObject,
  previewResponse: {
    type: "object",
    required: ["data"],
    properties: {
      data: {
        type: "object",
        required: ["cart", "shipping"],
        properties: {
          cart: openApiCartView,
          shipping: { type: "array", items: shippingQuote },
        },
      },
    },
  } satisfies SchemaObject,
  createResponse: {
    type: "object",
    required: ["data"],
    properties: {
      data: {
        type: "object",
        required: ["order", "reservations"],
        properties: {
          order: {
            type: "object",
            required: [
              "id",
              "number",
              "status",
              "items",
              "subtotal",
              "discount",
              "shipping",
              "total",
              "address",
              "shippingQuote",
              "pricePolicyRevision",
              "reservationExpiresAt",
              "createdAt",
            ],
            properties: {
              id: { type: "string" },
              number: { type: "string" },
              status: { type: "string", enum: ["PENDING_PAYMENT"] },
              items: {
                type: "array",
                items: {
                  type: "object",
                  required: [
                    "variantId",
                    "productTitle",
                    "variantTitle",
                    "sku",
                    "quantity",
                    "unitPrice",
                    "lineTotal",
                  ],
                  properties: {
                    variantId: { type: "string" },
                    productTitle: { type: "string" },
                    variantTitle: { type: "string", nullable: true },
                    sku: { type: "string" },
                    quantity: { type: "integer", minimum: 1, maximum: 999999 },
                    unitPrice: money,
                    lineTotal: money,
                  },
                },
              },
              subtotal: money,
              discount: money,
              shipping: money,
              total: money,
              address,
              shippingQuote,
              pricePolicyRevision: { type: "string" },
              reservationExpiresAt: { type: "string", format: "date-time" },
              createdAt: { type: "string", format: "date-time" },
            },
          },
          reservations: {
            type: "array",
            items: {
              type: "object",
              required: ["id", "variantId", "quantity", "expiresAt"],
              properties: {
                id: { type: "string" },
                variantId: { type: "string" },
                quantity: { type: "integer", minimum: 1 },
                expiresAt: { type: "string", format: "date-time" },
              },
            },
          },
        },
      },
    },
  } satisfies SchemaObject,
  failures: {
    validation: failureError(["INVALID_REQUEST", "VALIDATION_ERROR"], 400),
    unauthorized: failureError(["AUTH_SESSION_INVALID"], 401),
    forbidden: failureError(["FORBIDDEN"], 403),
    notFound: failureError(["SKU_NOT_FOUND"], 404),
    conflict: failureError(
      [
        "CART_EMPTY",
        "QUOTE_CHANGED",
        "SHIPPING_QUOTE_CHANGED",
        "SHIPPING_UNAVAILABLE",
        "INSUFFICIENT_STOCK",
        "IDEMPOTENCY_CONFLICT",
        "CONFLICT",
      ],
      409,
    ),
    unprocessable: failureError(["INVALID_REQUEST"], 422),
  },
};
