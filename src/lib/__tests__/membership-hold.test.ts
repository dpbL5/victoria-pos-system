import { describe, it, expect, vi, beforeEach } from 'vitest'

const fakeStore = vi.hoisted(() => ({
  shift: { findFirst: vi.fn() },
  membership: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  membershipHold: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  membershipPlan: { findUnique: vi.fn() },
  customer: { findUnique: vi.fn(), create: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  session: { findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
  invoice: { create: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
  invoiceItem: { create: vi.fn() },
  payment: { create: vi.fn() },
  stockMovement: { create: vi.fn() },
  appSetting: { findUnique: vi.fn(), upsert: vi.fn(), findMany: vi.fn() },
  activityLog: { create: vi.fn() },
}))

vi.mock('@/lib/infrastructure/prisma', () => ({
  prisma: { $transaction: (work: (store: unknown) => Promise<unknown>) => work(fakeStore) },
}))

import {
  holdMembership,
  cancelMembershipHold,
  calculateHoldPeriod,
  countElapsedHoldMonths,
  calculateEarlyCancelExpiresAt,
  calculateLockerFee,
  getHoldState,
  isHoldActive,
} from '@/lib/memberships'
import { createRepositories } from '@/lib/infrastructure/repositories'
import { mapCheckInError, checkIn } from '@/lib/sessions/use-cases/check-in'
import type { Repositories } from '@/lib/infrastructure/repositories'

const repos = createRepositories(fakeStore as never)

const HOLD_START = new Date('2026-08-10T00:00:00Z')
const ORIGINAL_EXPIRY = new Date('2026-09-01T00:00:00Z')
const RESUME_AT = new Date('2026-11-10T00:00:00Z')
const EXTENDED_EXPIRY = new Date('2026-12-01T00:00:00Z')

function makeMembership(overrides: Record<string, unknown> = {}) {
  return {
    id: 'mem-1',
    customerId: 'cust-1',
    planId: 'plan-1',
    startsAt: new Date('2026-08-01T00:00:00Z'),
    expiresAt: ORIGINAL_EXPIRY,
    status: 'ACTIVE',
    hasLocker: false,
    hold: null,
    plan: { id: 'plan-1', name: 'Gói tháng', durationMonths: 1, price: 300000, isActive: true },
    ...overrides,
  }
}

function makeHold(overrides: Record<string, unknown> = {}) {
  return {
    id: 'hold-1',
    membershipId: 'mem-1',
    customerId: 'cust-1',
    months: 3,
    feePerMonth: 100000,
    totalFee: 300000,
    startedAt: HOLD_START,
    resumeAt: RESUME_AT,
    originalExpiresAt: ORIGINAL_EXPIRY,
    extendedExpiresAt: EXTENDED_EXPIRY,
    cancelledAt: null,
    cancelledBy: null,
    cancelledExpiresAt: null,
    invoiceId: null,
    ...overrides,
  }
}

function resetMocks() {
  vi.clearAllMocks()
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
    return null
  })
  fakeStore.invoice.create.mockResolvedValue({ id: 'inv-1' })
  fakeStore.payment.create.mockResolvedValue({ id: 'pay-1' })
  fakeStore.activityLog.create.mockResolvedValue({})
  fakeStore.customer.update.mockResolvedValue({})
}

describe('pure hold helpers', () => {
  it('calculateHoldPeriod cộng tháng và clamp ngày cuối tháng', () => {
    const period = calculateHoldPeriod(new Date('2026-01-31T00:00:00Z'), new Date('2026-02-28T00:00:00Z'), 3)
    // 31/01 + 3 tháng = 30/04 (tháng 4 chỉ có 30 ngày); 28/02 + 3 tháng = 28/05
    expect(period.resumeAt.toISOString().slice(0, 10)).toBe('2026-04-30')
    expect(period.extendedExpiresAt.toISOString().slice(0, 10)).toBe('2026-05-28')
  })

  it('countElapsedHoldMonths đếm số tháng tròn (floor)', () => {
    expect(countElapsedHoldMonths(HOLD_START, new Date('2026-08-25T00:00:00Z'), 3)).toBe(0)
    expect(countElapsedHoldMonths(HOLD_START, new Date('2026-09-10T00:00:00Z'), 3)).toBe(1)
    expect(countElapsedHoldMonths(HOLD_START, new Date('2026-10-12T00:00:00Z'), 3)).toBe(2)
    expect(countElapsedHoldMonths(HOLD_START, new Date('2026-12-01T00:00:00Z'), 3)).toBe(3)
  })

  it('calculateEarlyCancelExpiresAt chỉ cộng số tháng thực tế', () => {
    const hold = { startedAt: HOLD_START, originalExpiresAt: ORIGINAL_EXPIRY, months: 3 }
    const result = calculateEarlyCancelExpiresAt(hold, new Date('2026-10-12T00:00:00Z'))
    expect(result.usedMonths).toBe(2)
    expect(result.expiresAt.toISOString().slice(0, 10)).toBe('2026-11-01')
  })

  it('calculateLockerFee = số tháng × phí tháng', () => {
    expect(calculateLockerFee(3, 100000)).toBe(300000)
    expect(calculateLockerFee(1, 0)).toBe(0)
  })

  it('isHoldActive / getHoldState derive bằng ngày, không cần cron', () => {
    const hold = makeHold()
    expect(isHoldActive(hold, new Date('2026-08-05T00:00:00Z'))).toBe(false)
    expect(isHoldActive(hold, HOLD_START)).toBe(true)
    expect(isHoldActive(hold, new Date('2026-11-10T00:00:00Z'))).toBe(false)
    expect(isHoldActive({ ...hold, cancelledAt: HOLD_START }, HOLD_START)).toBe(false)
    expect(getHoldState(hold, HOLD_START)).toBe('ACTIVE')
    expect(getHoldState(hold, RESUME_AT)).toBe('ENDED')
    expect(getHoldState({ ...hold, cancelledAt: HOLD_START }, HOLD_START)).toBe('CANCELLED')
  })
})

describe('holdMembership', () => {
  beforeEach(resetMocks)

  it('tạo hold + cộng hạn + invoice/payment + audit trong transaction', async () => {
    const result = await holdMembership(
      { staffId: 'staff-1', membershipId: 'mem-1', months: 3, paymentMethod: 'CASH', at: HOLD_START },
      repos
    )

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value).toMatchObject({
      holdId: 'hold-1',
      invoiceId: 'inv-1',
      membershipPaymentId: 'pay-1',
      totalFee: 300000,
    })
    expect(result.value.expiresAt.toISOString().slice(0, 10)).toBe('2026-12-01')
    expect(result.value.resumeAt.toISOString().slice(0, 10)).toBe('2026-11-10')

    expect(fakeStore.membershipHold.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        membershipId: 'mem-1',
        customerId: 'cust-1',
        months: 3,
        feePerMonth: 100000,
        totalFee: 300000,
        startedAt: HOLD_START,
        resumeAt: RESUME_AT,
        originalExpiresAt: ORIGINAL_EXPIRY,
        extendedExpiresAt: EXTENDED_EXPIRY,
      }),
    })
    expect(fakeStore.membership.update).toHaveBeenCalledWith({
      where: { id: 'mem-1' },
      data: { expiresAt: EXTENDED_EXPIRY },
    })
    // Các kỳ đã gia hạn sớm nối sau cũng dịch +3 tháng
    expect(fakeStore.membership.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { customerId: 'cust-1', status: 'ACTIVE', startsAt: { gte: ORIGINAL_EXPIRY } },
    }))

    const invoiceCall = fakeStore.invoice.create.mock.calls[0][0]
    expect(invoiceCall.data).toMatchObject({ grandTotal: 300000, subtotal: 300000 })
    expect(invoiceCall.data.items.create[0]).toMatchObject({
      type: 'MEMBERSHIP_FEE',
      quantity: 3,
      unitPrice: 100000,
      total: 300000,
      metadata: expect.objectContaining({
        kind: 'MEMBERSHIP_HOLD',
        holdId: 'hold-1',
        membershipId: 'mem-1',
        months: 3,
      }),
    })
    expect(fakeStore.payment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'MEMBERSHIP',
        membershipId: 'mem-1',
        grandTotal: 300000,
      }),
    })
    expect(fakeStore.customer.update).toHaveBeenCalledWith({
      where: { id: 'cust-1' },
      data: { totalSpent: { increment: 300000 } },
    })
    expect(fakeStore.activityLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'MEMBERSHIP_HOLD' }),
    })
  })

  it('trả HOLD_MONTHS_INVALID khi số tháng ngoài 1..3', async () => {
    const result = await holdMembership(
      { staffId: 'staff-1', membershipId: 'mem-1', months: 4, paymentMethod: 'CASH' },
      repos
    )
    expect(result).toEqual({ ok: false, error: { code: 'HOLD_MONTHS_INVALID' } })
    expect(fakeStore.membershipHold.create).not.toHaveBeenCalled()
  })

  it('trả HOLD_ALREADY_USED khi kỳ hạn đã có hold', async () => {
    fakeStore.membership.findUnique.mockResolvedValue(makeMembership({ hold: makeHold({ cancelledAt: HOLD_START }) }))
    const result = await holdMembership(
      { staffId: 'staff-1', membershipId: 'mem-1', months: 1, paymentMethod: 'CASH' },
      repos
    )
    expect(result).toEqual({ ok: false, error: { code: 'HOLD_ALREADY_USED' } })
  })

  it('trả HOLD_FEE_NOT_CONFIGURED khi chưa cấu hình phí bảo lưu', async () => {
    fakeStore.appSetting.findUnique.mockResolvedValue(null)
    const result = await holdMembership(
      { staffId: 'staff-1', membershipId: 'mem-1', months: 1, paymentMethod: 'CASH', at: HOLD_START },
      repos
    )
    expect(result).toEqual({ ok: false, error: { code: 'HOLD_FEE_NOT_CONFIGURED' } })
    expect(fakeStore.membershipHold.create).not.toHaveBeenCalled()
  })

  it('trả ACTIVE_SESSION_EXISTS khi khách đang có phiên chơi', async () => {
    fakeStore.session.findFirst.mockResolvedValue({ id: 'sess-1' })
    const result = await holdMembership(
      { staffId: 'staff-1', membershipId: 'mem-1', months: 1, paymentMethod: 'CASH', at: HOLD_START },
      repos
    )
    expect(result).toEqual({ ok: false, error: { code: 'ACTIVE_SESSION_EXISTS' } })
  })

  it('trả SHIFT_REQUIRED khi chưa có ca mở', async () => {
    fakeStore.shift.findFirst.mockResolvedValue(null)
    const result = await holdMembership(
      { staffId: 'staff-1', membershipId: 'mem-1', months: 1, paymentMethod: 'CASH' },
      repos
    )
    expect(result).toEqual({ ok: false, error: { code: 'SHIFT_REQUIRED' } })
  })
})

describe('cancelMembershipHold', () => {
  beforeEach(resetMocks)

  it('huỷ sớm: không hoàn phí, cộng hạn theo số tháng tròn thực tế', async () => {
    const result = await cancelMembershipHold(
      { staffId: 'staff-1', membershipId: 'mem-1', at: new Date('2026-10-12T00:00:00Z') },
      repos
    )

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.usedMonths).toBe(2)
    expect(result.value.expiresAt.toISOString().slice(0, 10)).toBe('2026-11-01')

    expect(fakeStore.membership.update).toHaveBeenCalledWith({
      where: { id: 'mem-1' },
      data: { expiresAt: new Date('2026-11-01T00:00:00Z') },
    })
    expect(fakeStore.membershipHold.update).toHaveBeenCalledWith({
      where: { id: 'hold-1' },
      data: expect.objectContaining({
        cancelledAt: new Date('2026-10-12T00:00:00Z'),
        cancelledBy: 'staff-1',
        cancelledExpiresAt: new Date('2026-11-01T00:00:00Z'),
      }),
    })
    expect(fakeStore.activityLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'MEMBERSHIP_HOLD_CANCEL' }),
    })
  })

  it('trả HOLD_ENDED khi đã quá resumeAt', async () => {
    const result = await cancelMembershipHold(
      { staffId: 'staff-1', membershipId: 'mem-1', at: RESUME_AT },
      repos
    )
    expect(result).toEqual({ ok: false, error: { code: 'HOLD_ENDED' } })
  })

  it('trả HOLD_ALREADY_CANCELLED khi hold đã huỷ trước đó', async () => {
    fakeStore.membershipHold.findUnique.mockResolvedValue(makeHold({ cancelledAt: HOLD_START }))
    const result = await cancelMembershipHold(
      { staffId: 'staff-1', membershipId: 'mem-1', at: HOLD_START },
      repos
    )
    expect(result).toEqual({ ok: false, error: { code: 'HOLD_ALREADY_CANCELLED' } })
  })
})

describe('check-in hội viên đang bảo lưu', () => {
  it('trả MEMBERSHIP_ON_HOLD kèm resumeAt thay vì MEMBERSHIP_REQUIRED', async () => {
    const deps = {
      customer: {
        findById: vi.fn(async () => ({
          id: 'cust-1', fullName: 'Nguyễn Văn A', phone: '0900000000', type: 'MEMBER',
        })),
      },
      session: { findActiveByCustomer: vi.fn(async () => null) },
      membership: {
        findActive: vi.fn(async () => null),
        findActiveHold: vi.fn(async () => ({ id: 'hold-1', resumeAt: RESUME_AT })),
      },
    } as unknown as Repositories

    const result = await checkIn(
      { staffId: 'staff-1', customerId: 'cust-1', now: new Date('2026-10-01T00:00:00Z') },
      deps
    )
    expect(result).toEqual({
      ok: false,
      error: { code: 'MEMBERSHIP_ON_HOLD', detail: RESUME_AT.toISOString() },
    })
  })

  it('map MEMBERSHIP_ON_HOLD → 409 với ngày hoạt động lại', () => {
    const mapped = mapCheckInError({ code: 'MEMBERSHIP_ON_HOLD', detail: RESUME_AT.toISOString() })
    expect(mapped.status).toBe(409)
    expect(mapped.message).toContain('bảo lưu')
    expect(mapped.message).toContain('10/11/2026')
  })
})
