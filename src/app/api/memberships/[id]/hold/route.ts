import { NextRequest } from 'next/server'
import { requireMutationAuth, userHasPermission } from '@/lib/shared/auth'
import {
  holdMembership,
  mapHoldMembershipError,
  holdMembershipSchema,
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
    if (!userHasPermission(auth, 'memberships.hold')) {
      return apiError({ code: 'FORBIDDEN', message: 'Bạn không có quyền bảo lưu hội viên', status: 403 })
    }

    const { id } = await params
    const body = await request.json()
    const parsed = holdMembershipSchema.safeParse(body)
    if (!parsed.success) {
      return apiError({ code: 'VALIDATION', message: parsed.error.issues[0].message, status: 400 })
    }

    const result = await holdMembership({
      staffId: auth.userId,
      membershipId: id,
      months: parsed.data.months,
      paymentMethod: parsed.data.paymentMethod,
      notes: parsed.data.notes,
    })

    return resultToResponse(result, mapHoldMembershipError, 201)
  } catch (error) {
    const message = (error as Error).message
    if (message === 'UNAUTHORIZED') return apiError(ERR_UNAUTHORIZED)
    if (message === 'CSRF_MISMATCH') return apiError(ERR_CSRF)
    if (message === 'RATE_LIMITED') return apiError(ERR_RATE_LIMITED)
    if ((error as { code?: string }).code === 'P2034') {
      return apiError({ code: 'CONFLICT', message: 'Dữ liệu vừa thay đổi. Hãy tải lại và thử lại', status: 409 })
    }
    console.error('POST /api/memberships/[id]/hold error:', error)
    return apiError({ code: 'SERVER_ERROR', message: 'Lỗi máy chủ', status: 500 })
  }
}
