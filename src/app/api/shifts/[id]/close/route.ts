import { NextRequest } from 'next/server'
import { requireMutationAuth, userHasPermission } from '@/lib/shared/auth'
import { closeShift, mapCloseShiftError, closeShiftSchema } from '@/lib/shifts'
import {
  apiError,
  resultToResponse,
  ERR_UNAUTHORIZED,
  ERR_CSRF,
  ERR_RATE_LIMITED,
} from '@/lib/infrastructure/api-helpers'

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireMutationAuth(request)
    if (!userHasPermission(auth, 'shifts.close')) {
      return apiError({ code: 'FORBIDDEN', message: 'Bạn không có quyền đóng ca', status: 403 })
    }

    const { id } = await params
    const body = await request.json()
    const parsed = closeShiftSchema.safeParse(body)

    if (!parsed.success) {
      return apiError({ code: 'VALIDATION', message: parsed.error.issues[0].message, status: 400 })
    }

    const result = await closeShift({
      shiftId: id,
      staffId: auth.userId,
      canClose: true,
      username: auth.username,
      fullName: auth.fullName,
      closingCash: parsed.data.closingCash,
      notes: parsed.data.notes,
      toolCounts: parsed.data.toolCounts,
    })

    return resultToResponse(result, mapCloseShiftError)
  } catch (error) {
    const message = (error as Error).message
    if (message === 'UNAUTHORIZED') return apiError(ERR_UNAUTHORIZED)
    if (message === 'CSRF_MISMATCH') return apiError(ERR_CSRF)
    if (message === 'RATE_LIMITED') return apiError(ERR_RATE_LIMITED)
    console.error('POST /api/shifts/[id]/close error:', error)
    return apiError({ code: 'SERVER_ERROR', message: 'Lỗi máy chủ', status: 500 })
  }
}
