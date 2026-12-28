import { NextRequest } from 'next/server'
import { requireMutationAuth } from '@/lib/shared/auth'
import { withApiDiagnostics } from '@/lib/infrastructure/api-diagnostics'
import { userHasPermission } from '@/lib/shared/auth'
import { renewMembership, mapRenewMembershipError, renewMembershipSchema } from '@/lib/memberships'
import {
  apiError,
  resultToResponse,
  ERR_UNAUTHORIZED,
  ERR_CSRF,
  ERR_RATE_LIMITED,
} from '@/lib/infrastructure/api-helpers'

async function postMembershipRenewal(request: NextRequest) {
  try {
    const auth = await requireMutationAuth(request)
    if (!userHasPermission(auth, 'memberships.renew')) {
      return apiError({ code: 'FORBIDDEN', message: 'Bạn không có quyền gia hạn hội viên', status: 403 })
    }

    const body = await request.json()
    const parsed = renewMembershipSchema.safeParse(body)

    if (!parsed.success) {
      return apiError({ code: 'VALIDATION', message: parsed.error.issues[0].message, status: 400 })
    }

    if (parsed.data.paidAt && !userHasPermission(auth, 'memberships.backdate')) {
      return apiError({ code: 'FORBIDDEN', message: 'Chỉ quản trị viên được chọn ngày thu phí', status: 403 })
    }

    const paidAt = parsed.data.paidAt ? new Date(parsed.data.paidAt) : new Date()
    if (paidAt.getTime() > Date.now() + 5 * 60 * 1000) {
      return apiError({ code: 'VALIDATION', message: 'Ngày thu phí không được ở tương lai', status: 400 })
    }

    const result = await renewMembership({
      staffId: auth.userId,
      customerId: parsed.data.customerId,
      planId: parsed.data.planId,
      paymentMethod: parsed.data.paymentMethod,
      paidAt,
      notes: parsed.data.notes,
      locker: parsed.data.locker,
    })

    return resultToResponse(result, mapRenewMembershipError, 201)
  } catch (error) {
    const message = (error as Error).message
    if (message === 'UNAUTHORIZED') return apiError(ERR_UNAUTHORIZED)
    if (message === 'CSRF_MISMATCH') return apiError(ERR_CSRF)
    if (message === 'RATE_LIMITED') return apiError(ERR_RATE_LIMITED)
    if ((error as { code?: string }).code === 'P2034') {
      return apiError({ code: 'CONFLICT', message: 'Dữ liệu vừa thay đổi. Hãy tải lại và thử lại', status: 409 })
    }
    console.error('POST /api/memberships/renew error:', error)
    return apiError({ code: 'SERVER_ERROR', message: 'Lỗi máy chủ', status: 500 })
  }
}

export const POST = withApiDiagnostics('POST /api/memberships/renew', postMembershipRenewal)
