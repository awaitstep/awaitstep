import { nanoid } from 'nanoid'
import { hashApiKey } from './api-key-hash.js'

const SECRET_LENGTH = 40
const PREFIX_LENGTH = 8
const SUFFIX_LENGTH = 4

/** A new secret, and what is stored of it: its hash, and enough of its ends to recognise it by. */
export async function newKeySecret(): Promise<{
  rawKey: string
  stored: { keyHash: string; keyPrefix: string; keySuffix: string }
}> {
  const rawKey = `ask_${nanoid(SECRET_LENGTH)}`
  return {
    rawKey,
    stored: {
      keyHash: await hashApiKey(rawKey),
      keyPrefix: rawKey.slice(0, PREFIX_LENGTH),
      keySuffix: rawKey.slice(-SUFFIX_LENGTH),
    },
  }
}
