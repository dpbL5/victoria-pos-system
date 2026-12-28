import { NextRequest } from 'next/server'
import { requireMutationAuth, userHasPermission } from '@/lib/shared/auth'
import { withApiDiagnostics } from '@/lib/infrastructure/api-diagnostics'
import { checkoutSessionSchema } from '@/lib/sessions'
import { checkOut, mapCheckoutError } from '@/lib/sessions'
import {
  apiError,
  resultToResponse,
  ERR_UNAUTHORIZED,
  ERR_CSRF,
  ERR_RATE_LIMITED,
} from '@/lib/infrastructure/api-helpers'

async function postCheckout(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireMutationAuth(request)
    if (!userHasPermission(auth, 'sessions.checkout')) {
      return apiError({ code: 'FORBIDDEN', message: 'Bạn không có quyền checkout', status: 403 })
    }
    const { id } = await params

    const body = await request.json()
    const parsed = checkoutSessionSchema.safeParse(body)

    if (!parsed.success) {
      return apiError({ code: 'VALIDATION', message: parsed.error.issues[0].message, status: 400 })
    }

    const result = await checkOut({
      sessionId: id,
      staffId: auth.userId,
      paymentMethod: parsed.data.paymentMethod,
      promotionRuleId: parsed.data.promotionRuleId ?? undefined,
      endTime: parsed.data.endTime ? new Date(parsed.data.endTime) : undefined,
      items: parsed.data.items,
      notes: parsed.data.notes,
      pricingGroupId: parsed.data.pricingGroupId,
      playerCount: parsed.data.playerCount,
      parkingVehicleCount: parsed.data.parkingVehicleCount ?? 0,
      pricingRuleId: parsed.data.pricingRuleId,
      groups: parsed.data.groups,
      playerIds: parsed.data.playerIds,
      groupPricingRuleIds: parsed.data.groupPricingRuleIds,
    })

    return resultToResponse(result, mapCheckoutError)
  } catch (error) {
    const message = (error as Error).message
    if (message === 'UNAUTHORIZED') return apiError(ERR_UNAUTHORIZED)
    if (message === 'CSRF_MISMATCH') return apiError(ERR_CSRF)
    if (message === 'RATE_LIMITED') return apiError(ERR_RATE_LIMITED)
    console.error('POST /api/sessions/[id]/checkout error:', error)
    return apiError({ code: 'SERVER_ERROR', message: 'Lỗi máy chủ', status: 500 })
  }
}

export const POST = withApiDiagnostics('POST /api/sessions/[id]/checkout', postCheckout)
