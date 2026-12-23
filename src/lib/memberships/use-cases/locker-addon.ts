import { fail } from '@/lib/infrastructure/db-helpers'
import type { Repositories } from '@/lib/infrastructure/repositories'
import { SETTING_KEYS } from '@/lib/settings/ports'
import { calculateLockerFee } from '../helpers'

export interface LockerAddon {
  durationMonths: number
  lockerFeePerMonth: number
  lockerFee: number
}

/**
 * Kiểm tra cấu hình phí + sức chứa tủ trong transaction rồi tính phí locker.
 * - Phí locker chưa cấu hình (null) → LOCKER_FEE_NOT_CONFIGURED (0 là miễn phí hợp lệ)
 * - Đếm distinct hội viên đang giữ locker còn hạn, loại trừ khách đang gia hạn
 *   (khách đã giữ tủ thì giữ chỗ cũ, không tính thêm slot)
 */
export async function resolveLockerAddon(
  tx: Repositories,
  input: { durationMonths: number; now: Date; excludeCustomerId?: string }
): Promise<LockerAddon> {
  const feeRaw = await tx.settings.get(SETTING_KEYS.LOCKER_FEE_PER_MONTH)
  if (feeRaw === null || feeRaw.trim() === '') fail('LOCKER_FEE_NOT_CONFIGURED')
  const lockerFeePerMonth = Number(feeRaw)
  if (!Number.isFinite(lockerFeePerMonth) || lockerFeePerMonth < 0) {
    fail('LOCKER_FEE_NOT_CONFIGURED')
  }

  const totalRaw = await tx.settings.get(SETTING_KEYS.LOCKER_TOTAL_COUNT)
  const totalLockers = Number(totalRaw ?? '0')
  if (!Number.isFinite(totalLockers) || totalLockers < 0) fail('LOCKER_FULL')

  const inUse = await tx.membership.countLockerHolders(input.now, input.excludeCustomerId)
  if (inUse >= totalLockers) fail('LOCKER_FULL')

  return {
    durationMonths: input.durationMonths,
    lockerFeePerMonth,
    lockerFee: calculateLockerFee(input.durationMonths, lockerFeePerMonth),
  }
}
