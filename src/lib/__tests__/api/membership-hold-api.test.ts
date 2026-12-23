import { describe, it, expect, vi, beforeEach } from 'vitest'

const fakeStore = vi.hoisted(() => {
  const store = {
    shift: { findFirst: vi.fn() },
    membership: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    membershipHold: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    membershipPlan: { findUnique: vi.fn(), findMany: vi.fn() },
    customer: { findUnique: vi.fn(), create: vi.fn(), findFirst: vi.fn(), update: vi.fn(), findMany: vi.fn() },
    session: { findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
    invoice: { create: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    invoiceItem: { create: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
    payment: { create: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn(), count: vi.fn() },
    stockMovement: { create: vi.fn() },
    appSetting: { findUnique: vi.fn(), upsert: vi.fn(), findMany: vi.fn() },
    activityLog: { create: vi.fn(), findMany: vi.fn() },
  }
  return {
    ...store,
    $transaction: (work: (tx: unknown) => Promise<unknown>) => work(store),
  }
})

vi.mock('@/lib/infrastructure/prisma', () => ({ prisma: fakeStore }))

const authState = vi.hoisted(() => ({ permissions: [] as string[] }))

vi.mock('@/lib/shared/auth', () => ({
  requireAuth: vi.fn(async () => ({ userId: 'staff-1', username: 'nv_a', fullName: 'Nhân viên A', role: null })),
  userHasPermission: vi.fn((_user: unknown, ...keys: string[]) =>
    keys.some((key) => authState.permissions.includes(key))
  ),
  requireMutationAuth: vi.fn(async () => ({ userId: 'staff-1', username: 'nv_a', fullName: 'Nhân viên A', role: null })),
}))

import { POST as holdHandler } from '@/app/api/memberships/[id]/hold/route'
import { POST as cancelHandler } from '@/app/api/memberships/[id]/hold/cancel/route'
import { GET as lockersHandler } from '@/app/api/lockers/route'
import { invoke } from '../helpers/api-test'

const DAY = 24 * 60 * 60 * 1000

function makeMembership(overrides: Record<string, unknown> = {}) {
  const now = Date.now()
  return {
    id: 'mem-1',
    customerId: 'cust-1',
    planId: 'plan-1',
    startsAt: new Date(now - 30 * DAY),
    expiresAt: new Date(now + 20 * DAY),
    status: 'ACTIVE',
    hasLocker: false,
    hold: null,
    plan: { id: 'plan-1', name: 'Gói tháng', durationMonths: 1, price: 300000, isActive: true },
    ...overrides,
  }
}

function makeHold(overrides: Record<string, unknown> = {}) {
  const now = Date.now()
  return {
    id: 'hold-1',
    membershipId: 'mem-1',
    customerId: 'cust-1',
    months: 3,
    feePerMonth: 100000,
    totalFee: 300000,
    startedAt: new Date(now - 10 * DAY),
    resumeAt: new Date(now + 80 * DAY),
    originalExpiresAt: new Date(now + 20 * DAY),
    extendedExpiresAt: new Date(now + 110 * DAY),
    cancelledAt: null,
    cancelledBy: null,
    cancelledExpiresAt: null,
    invoiceId: null,
    ...overrides,
  }
}

function resetMocks() {
  vi.clearAllMocks()
  authState.permissions = []
  fakeStore.shift.findFirst.mockResolvedValue({ id: 'shift-1' })
  fakeStore.membership.findUnique.mockResolvedValue(makeMembership())
  fakeStore.membership.findMany.mockResolvedValue([])
  fakeStore.membership.update.mockResolvedValue({})
  fakeStore.membershipHold.findFirst.mockResolvedValue(null)
  fakeStore.membershipHold.findUnique.mockResolvedValue(makeHold())
  fakeStore.membershipHold.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    id: 'hold-1',
    ...data,
  }))
  fakeStore.membershipHold.update.mockResolvedValue({})
  fakeStore.session.findFirst.mockResolvedValue(null)
  fakeStore.appSetting.findUnique.mockImplementation(async ({ where }: { where: { key: string } }) => {
    if (where.key === 'MEMBERSHIP_HOLD_FEE_PER_MONTH') return { value: '100000' }
    if (where.key === 'LOCKER_TOTAL_COUNT') return { value: '3' }
    return null
  })
  fakeStore.invoice.create.mockResolvedValue({ id: 'inv-1' })
  fakeStore.payment.create.mockResolvedValue({ id: 'pay-1' })
  fakeStore.customer.update.mockResolvedValue({})
  fakeStore.activityLog.create.mockResolvedValue({})
}

describe('POST /api/memberships/[id]/hold', () => {
  beforeEach(resetMocks)

  it('trả 403 khi thiếu quyền memberships.hold', async () => {
    const { status, json } = await invoke(holdHandler, {
      params: { id: 'mem-1' },
      body: { months: 1, paymentMethod: 'CASH' },
    })
    expect(status).toBe(403)
    expect(json.success).toBe(false)
  })

  it('trả 400 VALIDATION khi months ngoài 1..3', async () => {
    authState.permissions = ['memberships.hold']
    const { status, json } = await invoke(holdHandler, {
      params: { id: 'mem-1' },
      body: { months: 4, paymentMethod: 'CASH' },
    })
    expect(status).toBe(400)
    expect(json.code).toBe('VALIDATION')
  })

  it('trả 201 khi bảo lưu thành công', async () => {
    authState.permissions = ['memberships.hold']
    const { status, json } = await invoke(holdHandler, {
      params: { id: 'mem-1' },
      body: { months: 2, paymentMethod: 'CASH' },
    })
    expect(status).toBe(201)
    expect(json.success).toBe(true)
    expect(json.data).toMatchObject({
      holdId: 'hold-1',
      invoiceId: 'inv-1',
      membershipPaymentId: 'pay-1',
      totalFee: 200000,
    })
  })
})

describe('POST /api/memberships/[id]/hold/cancel', () => {
  beforeEach(resetMocks)

  it('trả 403 khi thiếu quyền memberships.hold.cancel', async () => {
    const { status } = await invoke(cancelHandler, { params: { id: 'mem-1' } })
    expect(status).toBe(403)
  })

  it('trả 200 khi huỷ bảo lưu thành công', async () => {
    authState.permissions = ['memberships.hold.cancel']
    const { status, json } = await invoke(cancelHandler, { params: { id: 'mem-1' } })
    expect(status).toBe(200)
    expect(json.success).toBe(true)
    expect(fakeStore.membershipHold.update).toHaveBeenCalled()
  })
})

describe('GET /api/lockers', () => {
  beforeEach(resetMocks)

  it('trả 403 khi thiếu quyền lockers.view', async () => {
    const { status } = await invoke(lockersHandler, { method: 'GET' })
    expect(status).toBe(403)
  })

  it('trả tổng số tủ, đang dùng, còn trống và danh sách dedupe theo khách', async () => {
    authState.permissions = ['lockers.view']
    const now = Date.now()
    fakeStore.membership.findMany.mockResolvedValue([
      {
        id: 'mem-2',
        customerId: 'cust-1',
        startsAt: new Date(now - DAY),
        expiresAt: new Date(now + 60 * DAY),
        customer: { id: 'cust-1', fullName: 'Nguyễn Văn A', phone: '0900000000' },
        hold: null,
      },
      {
        id: 'mem-1',
        customerId: 'cust-1',
        startsAt: new Date(now - 30 * DAY),
        expiresAt: new Date(now + 20 * DAY),
        customer: { id: 'cust-1', fullName: 'Nguyễn Văn A', phone: '0900000000' },
        hold: null,
      },
    ])
    const { status, json } = await invoke(lockersHandler, { method: 'GET' })
    expect(status).toBe(200)
    expect(json.success).toBe(true)
    expect(json.data).toMatchObject({
      total: 3,
      inUse: 1,
      available: 2,
    })
    const holders = (json.data as { holders: Array<{ customerId: string }> }).holders
    expect(holders).toHaveLength(1)
    expect(holders[0].customerId).toBe('cust-1')
  })
})
