import { z } from 'zod'

/** When a key stops working: still ahead, kept to the millisecond as every database can read it back; null is never. */
export const keyExpirySchema = z
  .string()
  .datetime()
  .refine((value) => Date.parse(value) > Date.now(), 'expiresAt must be in the future')
  .transform((value) => new Date(value).toISOString())
  .nullable()
