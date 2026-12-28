import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, requireMutationAuth, userHasPermission } from '@/lib/shared/auth'
import { repositories } from '@/lib/infrastructure/repositories'
import { createCustomerSchema } from '@/lib/memberships'

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth()
    if (!userHasPermission(auth, 'customers.view', 'memberships.view', 'memberships.register', 'memberships.renew', 'memberships.backdate', 'memberships.plans.manage')) {
      return NextResponse.json({ success: false, error: 'Bạn không có quyền xem khách hàng' }, { status: 403 })
    }

    const { searchParams } = new URL(request.url)
    const search = searchParams.get('search') || ''
    const type = searchParams.get('type')
    const includeMembershipStatus = searchParams.get('includeMembershipStatus') === 'true'
    const page = clampPositiveInt(searchParams.get('page'), 1, 1, 500)
    const limit = clampPositiveInt(searchParams.get('limit'), 20, 1, 100)
    const skip = (page - 1) * limit

    const { rows: customers, total } = await repositories.customer.findMany({
      search,
      ...(type === 'WALK_IN' || type === 'MEMBER' ? { type } : {}),
      skip,
      take: limit,
    })

    if (!includeMembershipStatus || customers.length === 0) {
      return NextResponse.json({
        success: true,
        data: customers,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      })
    }

    const now = new Date()
    const customerIds = customers.map((customer) => customer.id)
    const memberships = await repositories.membership.findManyByCustomer()
    const scoped = memberships.filter((m) => customerIds.includes(m.customerId))

    const membershipsByCustomer = new Map<string, typeof scoped>()
    for (const membership of scoped) {
      const existing = membershipsByCustomer.get(membership.customerId) ?? []
      existing.push(membership)
      membershipsByCustomer.set(membership.customerId, existing)
    }

    const data = customers.map((customer) => {
      const customerMemberships = membershipsByCustomer.get(customer.id) ?? []
      // Kỳ đã huỷ không còn hiệu lực (void hoá đơn phí hội viên) — loại khỏi mọi tính toán
      const activeMemberships = customerMemberships.filter(
        (membership) => membership.status === 'ACTIVE'
      )
      const currentMembership = activeMemberships.find((membership) =>
        membership.startsAt <= now && membership.expiresAt > now
      ) ?? null
      const currentHold = currentMembership?.hold
        && !currentMembership.hold.cancelledAt
        && currentMembership.hold.startedAt <= now
        && currentMembership.hold.resumeAt > now
        ? currentMembership.hold
        : null
      // Kỳ xa nhất = ngày hết hạn thực tế sau khi cộng dồn các lần gia hạn sớm
      const latestMembership = activeMemberships.reduce<(typeof activeMemberships)[number] | null>(
        (furthest, membership) =>
          !furthest || membership.expiresAt > furthest.expiresAt ? membership : furthest,
        null
      )

      return {
        ...customer,
        currentMembership,
        latestMembership,
        membershipStatus: currentHold
          ? 'HOLD'
          : currentMembership
            ? 'ACTIVE'
            : latestMembership
              ? 'EXPIRED'
              : 'NONE',
      }
    })

    return NextResponse.json({
      success: true,
      data,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    })
  } catch (error) {
    if ((error as Error).message === 'UNAUTHORIZED') {
      return NextResponse.json({ success: false, error: 'Chưa đăng nhập' }, { status: 401 })
    }
    console.error('GET /api/customers error:', error)
    return NextResponse.json({ success: false, error: 'Lỗi máy chủ' }, { status: 500 })
  }
}

function clampPositiveInt(
  value: string | null,
  fallback: number,
  min: number,
  max: number
): number {
  const parsed = Number.parseInt(value || '', 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireMutationAuth(request)
    if (!userHasPermission(auth, 'customers.create')) {
      return NextResponse.json({ success: false, error: 'Bạn không có quyền thêm khách hàng' }, { status: 403 })
    }

    const body = await request.json()
    const parsed = createCustomerSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0].message },
        { status: 400 }
      )
    }

    const customer = await repositories.customer.create({
      fullName: parsed.data.fullName,
      phone: parsed.data.phone || null,
      type: parsed.data.type,
    })

    return NextResponse.json({ success: true, data: customer }, { status: 201 })
  } catch (error) {
    const message = (error as Error).message
    if (message === 'UNAUTHORIZED') {
      return NextResponse.json({ success: false, error: 'Chưa đăng nhập' }, { status: 401 })
    }
    if (message === 'CSRF_MISMATCH') {
      return NextResponse.json({ success: false, error: 'Yêu cầu không hợp lệ (CSRF)' }, { status: 403 })
    }
    if (message === 'RATE_LIMITED') {
      return NextResponse.json({ success: false, error: 'Quá nhiều yêu cầu. Vui lòng thử lại sau.' }, { status: 429 })
    }
    console.error('POST /api/customers error:', error)
    return NextResponse.json({ success: false, error: 'Lỗi máy chủ' }, { status: 500 })
  }
}
