import { requireAuth, userHasPermission } from '@/lib/shared/auth'
import { repositories } from '@/lib/infrastructure/repositories'
import { SETTING_KEYS } from '@/lib/settings/ports'
import {
  apiError,
  apiSuccess,
  ERR_UNAUTHORIZED,
} from '@/lib/infrastructure/api-helpers'

export async function GET() {
  try {
    const auth = await requireAuth()
    if (!userHasPermission(auth, 'lockers.view')) {
      return apiError({ code: 'FORBIDDEN', message: 'Bạn không có quyền xem quản lý Locker', status: 403 })
    }

    const now = new Date()
    const [totalRaw, holders] = await Promise.all([
      repositories.settings.get(SETTING_KEYS.LOCKER_TOTAL_COUNT),
      repositories.membership.listLockerHolders(now),
    ])
    const totalLockers = Number(totalRaw ?? '0')
    const total = Number.isFinite(totalLockers) && totalLockers > 0 ? Math.floor(totalLockers) : 0
    const inUse = holders.length

    return apiSuccess({
      total,
      inUse,
      available: Math.max(0, total - inUse),
      holders: holders.map((holder) => ({
        customerId: holder.customerId,
        fullName: holder.fullName,
        phone: holder.phone,
        membershipId: holder.membershipId,
        startsAt: holder.startsAt.toISOString(),
        expiresAt: holder.expiresAt.toISOString(),
        hold: holder.hold
          ? {
              startedAt: holder.hold.startedAt.toISOString(),
              resumeAt: holder.hold.resumeAt.toISOString(),
              cancelledAt: holder.hold.cancelledAt?.toISOString() ?? null,
            }
          : null,
      })),
    })
  } catch (error) {
    if ((error as Error).message === 'UNAUTHORIZED') return apiError(ERR_UNAUTHORIZED)
    console.error('GET /api/lockers error:', error)
    return apiError({ code: 'SERVER_ERROR', message: 'Lỗi máy chủ', status: 500 })
  }
}
