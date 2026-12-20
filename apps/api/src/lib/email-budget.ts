import { createBudget } from '../middleware/rate-limit.js'
import type { SharedLimit } from './shared-limit.js'

/** Invitation emails one person may send an hour, from every place an invite is sent from. */
export const INVITE_EMAILS_PER_HOUR = 100
const HOUR_MS = 60 * 60_000

/** A person's hourly budget of invitation emails. */
export interface EmailBudget {
  /** Spends `cost` of the person's emails; false, spending nothing, past the budget. */
  take(userId: string, cost: number, now?: number): Promise<boolean>
  /**
   * Returns a spend that sent nothing to this process's count. A shared count
   * keeps it: one email's worth, spent by its own sender.
   */
  giveBack(userId: string, cost: number, spentAt: number): void
}

/**
 * The invitation-email budget, counted in this process and, where there is
 * one, in the count every copy of the app shares, so more copies never mean
 * more emails.
 */
export function createEmailBudget(shared?: SharedLimit): EmailBudget {
  const local = createBudget({ windowMs: HOUR_MS, max: INVITE_EMAILS_PER_HOUR })
  return {
    async take(userId, cost, now = Date.now()) {
      if (!local.take(userId, cost, now)) return false
      if (!shared || (await shared.take(`invite:${userId}`, cost))) return true
      local.giveBack(userId, cost, now)
      return false
    },
    giveBack: (userId, cost, spentAt) => local.giveBack(userId, cost, spentAt),
  }
}
