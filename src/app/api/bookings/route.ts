import { NextRequest } from 'next/server'
import { apiError, apiSuccess, ERR_CSRF, ERR_UNAUTHORIZED, ERR_RATE_LIMITED, resultToResponse } from '@/lib/infrastructure/api-helpers'
import { repositories } from '@/lib/infrastructure/repositories'
import { autoCancelStaleBookings, createBooking, createBookingSchema, mapBookingError } from '@/lib/bookings'
import { requireAuth, requireMutationAuth, userHasPermission } from '@/lib/shared/auth'
import { getVnWeekRange, parseStartOfDay, today } from '@/lib/shared/utils'

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth()
    if (!userHasPermission(auth, 'bookings.view')) {
      return apiError({ code: 'FORBIDDEN', message: 'Bạn không có quyền xem lịch đặt', status: 403 })
    }
    const weekStart = request.nextUrl.searchParams.get('weekStart') || getVnWeekRange(today()).from
    const parsedDate = new Date(`${weekStart}T00:00:00.000Z`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart) || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== weekStart || getVnWeekRange(weekStart).from !== weekStart) {
      return apiError({ code: 'VALIDATION', message: 'Tuần phải bắt đầu từ thứ Hai', status: 400 })
    }
    // Tự huỷ lịch quá ngày trước khi trả danh sách; lỗi dọn dẹp không chặn màn lịch.
    try {
      await autoCancelStaleBookings({ actorId: auth.userId })
    } catch (error) {
      console.error('GET /api/bookings auto-cancel error:', error)
    }
    const range = getVnWeekRange(weekStart)
    const rows = await repositories.booking!.findMany({
      from: parseStartOfDay(range.from),
      to: parseStartOfDay(range.to),
    })
    return apiSuccess(rows)
  } catch (error) {
    if ((error as Error).message === 'UNAUTHORIZED') return apiError(ERR_UNAUTHORIZED)
    console.error('GET /api/bookings error:', error)
    return apiError({ code: 'UNKNOWN', message: 'Lỗi máy chủ', status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireMutationAuth(request)
    if (!userHasPermission(auth, 'bookings.create')) {
      return apiError({ code: 'FORBIDDEN', message: 'Bạn không có quyền tạo lịch đặt', status: 403 })
    }
    const parsed = createBookingSchema.safeParse(await request.json())
    if (!parsed.success) return apiError({ code: 'VALIDATION', message: parsed.error.issues[0].message, status: 400 })
    return resultToResponse(await createBooking({ ...parsed.data, staffId: auth.userId }), mapBookingError, 201)
  } catch (error) {
    if ((error as Error).message === 'UNAUTHORIZED') return apiError(ERR_UNAUTHORIZED)
    if ((error as Error).message === 'CSRF_MISMATCH') return apiError(ERR_CSRF)
    if ((error as Error).message === 'RATE_LIMITED') return apiError(ERR_RATE_LIMITED)
    console.error('POST /api/bookings error:', error)
    return apiError({ code: 'UNKNOWN', message: 'Lỗi máy chủ', status: 500 })
  }
}
