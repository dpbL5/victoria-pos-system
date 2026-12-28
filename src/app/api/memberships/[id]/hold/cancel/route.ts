import { NextRequest } from 'next/server'
import { requireMutationAuth, userHasPermission } from '@/lib/shared/auth'
import {
  cancelMembershipHold,
  mapCancelHoldError,
} from '@/lib/memberships'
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
    if (!userHasPermission(auth, 'memberships.hold.cancel')) {
      return apiError({ code: 'FORBIDDEN', message: 'Bạn không có quyền huỷ bảo lưu hội viên', status: 403 })
    }

    const { id } = await params
    const result = await cancelMembershipHold({
      staffId: auth.userId,
      membershipId: id,
    })

    return resultToResponse(result, mapCancelHoldError)
  } catch (error) {
    const message = (error as Error).message
    if (message === 'UNAUTHORIZED') return apiError(ERR_UNAUTHORIZED)
    if (message === 'CSRF_MISMATCH') return apiError(ERR_CSRF)
    if (message === 'RATE_LIMITED') return apiError(ERR_RATE_LIMITED)
    if ((error as { code?: string }).code === 'P2034') {
      return apiError({ code: 'CONFLICT', message: 'Dữ liệu vừa thay đổi. Hãy tải lại và thử lại', status: 409 })
    }
    console.error('POST /api/memberships/[id]/hold/cancel error:', error)
    return apiError({ code: 'SERVER_ERROR', message: 'Lỗi máy chủ', status: 500 })
  }
}
