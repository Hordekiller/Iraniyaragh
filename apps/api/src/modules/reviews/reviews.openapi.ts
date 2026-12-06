import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { REVIEW_BODY_MAX, REVIEW_BODY_MIN, REVIEW_TITLE_MAX } from './reviews.validation';

export const ratingSchema: SchemaObject = { type: 'number', minimum: 1, maximum: 5, multipleOf: 0.1, example: 4.8 };
export const expectedVersionSchema: SchemaObject = { type: 'integer', minimum: 1 };
const title: SchemaObject = { type: 'string', nullable: true, maxLength: REVIEW_TITLE_MAX };
const body: SchemaObject = { type: 'string', minLength: REVIEW_BODY_MIN, maxLength: REVIEW_BODY_MAX };
const count: SchemaObject = { type: 'integer', minimum: 0 };
const timestamp: SchemaObject = { type: 'string', format: 'date-time' };

export const reviewInputSchema = {
  type: 'object', additionalProperties: false, required: ['rating', 'body'],
  properties: { rating: ratingSchema, title, body },
};

export const adminEntrySchema = {
  ...reviewInputSchema,
  required: [...reviewInputSchema.required, 'displayName'],
  properties: { ...reviewInputSchema.properties, displayName: { type: 'string', minLength: 1, maxLength: 99 } },
};

export const publicReviewListSchema: SchemaObject = {
  type: 'object', required: ['data'],
  properties: {
    data: {
      type: 'object', required: ['summary', 'items', 'meta'],
      properties: {
        summary: {
          type: 'object', required: ['average', 'count', 'counts'],
          properties: {
            average: { ...ratingSchema, nullable: true }, count,
            counts: { type: 'array', minItems: 5, maxItems: 5, items: count, description: 'Ratings bucketed to the nearest star, from one to five.' },
          },
        },
        items: {
          type: 'array', items: {
            type: 'object', additionalProperties: false,
            required: ['id', 'rating', 'title', 'body', 'authorName', 'verifiedPurchase', 'publishedAt', 'staffReply', 'staffRepliedAt'],
            properties: {
              id: { type: 'string' }, rating: ratingSchema, title, body, authorName: { type: 'string' },
              verifiedPurchase: { type: 'boolean' }, publishedAt: timestamp,
              staffReply: { type: 'string', nullable: true }, staffRepliedAt: { ...timestamp, nullable: true },
            },
          },
        },
        meta: {
          type: 'object', required: ['page', 'pages', 'total', 'perPage'],
          properties: { page: expectedVersionSchema, pages: expectedVersionSchema, total: count, perPage: expectedVersionSchema },
        },
      },
    },
  },
};
