// ── Membership helpers — pure + store-injected queries ─────
import { Prisma } from '@/generated/prisma/client'

type MembershipStore = Pick<Prisma.TransactionClient, 'membership'>

export const HOLD_MIN_MONTHS = 1
export const HOLD_MAX_MONTHS = 3

export interface MembershipHoldLike {
  startedAt: Date
  resumeAt: Date
  cancelledAt: Date | null
}

export type MembershipHoldState = 'ACTIVE' | 'ENDED' | 'CANCELLED'

/** Giữ nguyên ngày trong tháng khi cộng tháng (clamp về ngày cuối tháng) */
export function addMonthsKeepingDay(date: Date, months: number): Date {
  const result = new Date(date)
  const originalDay = result.getDate()
  result.setDate(1)
  result.setMonth(result.getMonth() + months)
  const lastDayOfTargetMonth = new Date(
    result.getFullYear(),
    result.getMonth() + 1,
    0
  ).getDate()
  result.setDate(Math.min(originalDay, lastDayOfTargetMonth))
  return result
}

/** Hold đang hiệu lực tại `at`: chưa huỷ và trong khoảng [startedAt, resumeAt) */
export function isHoldActive(hold: MembershipHoldLike | null | undefined, at: Date): boolean {
  if (!hold || hold.cancelledAt) return false
  return hold.startedAt <= at && hold.resumeAt > at
}

export function getHoldState(hold: MembershipHoldLike, at: Date): MembershipHoldState {
  if (hold.cancelledAt) return 'CANCELLED'
  return hold.resumeAt > at ? 'ACTIVE' : 'ENDED'
}

export function calculateHoldPeriod(
  startedAt: Date,
  originalExpiresAt: Date,
  months: number
): { resumeAt: Date; extendedExpiresAt: Date } {
  return {
    resumeAt: addMonthsKeepingDay(startedAt, months),
    extendedExpiresAt: addMonthsKeepingDay(originalExpiresAt, months),
  }
}

/** Số tháng tròn (floor) đã bảo lưu từ `startedAt` tới `at`, tối đa `maxMonths` */
export function countElapsedHoldMonths(startedAt: Date, at: Date, maxMonths: number): number {
  let used = 0
  while (used < maxMonths && addMonthsKeepingDay(startedAt, used + 1) <= at) {
    used += 1
  }
  return used
}

/** Huỷ bảo lưu sớm: expiresAt chỉ cộng số tháng tròn thực tế đã bảo lưu */
export function calculateEarlyCancelExpiresAt(
  hold: { startedAt: Date; originalExpiresAt: Date; months: number },
  cancelledAt: Date
): { usedMonths: number; expiresAt: Date } {
  const usedMonths = countElapsedHoldMonths(hold.startedAt, cancelledAt, hold.months)
  return {
    usedMonths,
    expiresAt: addMonthsKeepingDay(hold.originalExpiresAt, usedMonths),
  }
}

export function calculateLockerFee(durationMonths: number, feePerMonth: number): number {
  return durationMonths * feePerMonth
}

export async function findActiveMembership(
  db: MembershipStore,
  customerId: string,
  at: Date = new Date()
) {
  return db.membership.findFirst({
    where: {
      customerId,
      status: 'ACTIVE',
      startsAt: { lte: at },
      expiresAt: { gt: at },
      // Loại kỳ đang bảo lưu (hold chưa huỷ và còn trong khoảng startedAt..resumeAt)
      NOT: {
        hold: {
          is: {
            cancelledAt: null,
            startedAt: { lte: at },
            resumeAt: { gt: at },
          },
        },
      },
    },
    include: { plan: true },
    orderBy: { expiresAt: 'desc' },
  })
}

export async function findLatestMembership(
  db: MembershipStore,
  customerId: string
) {
  return db.membership.findFirst({
    where: { customerId, status: 'ACTIVE' },
    include: { plan: true },
    orderBy: { expiresAt: 'desc' },
  })
}

/**
 * Xác định kỳ hạn gia hạn:
 * - Hội viên còn hạn: kỳ mới nối tiếp sau expiresAt hiện tại.
 * - Hội viên hết hạn: kỳ mới bắt đầu từ ngày thanh toán.
 */
export function calculateRenewalPeriod(
  latestMembership: { expiresAt: Date } | null,
  durationMonths: number,
  paidAt: Date = new Date()
) {
  const startsAt =
    latestMembership && latestMembership.expiresAt > paidAt
      ? new Date(latestMembership.expiresAt)
      : new Date(paidAt)
  const expiresAt = addMonthsKeepingDay(startsAt, durationMonths)
  return { startsAt, expiresAt }
}
