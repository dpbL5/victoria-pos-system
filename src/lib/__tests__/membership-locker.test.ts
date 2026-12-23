import { describe, it, expect, vi, beforeEach } from 'vitest'

const fakeStore = vi.hoisted(() => ({
  shift: { findFirst: vi.fn() },
  membershipPlan: { findUnique: vi.fn() },
  customer: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn(), findFirst: vi.fn() },
  membership: { create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn() },
  membershipHold: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  appSetting: { findUnique: vi.fn(), upsert: vi.fn(), findMany: vi.fn() },
  invoice: { create: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
  invoiceItem: { create: vi.fn() },
  payment: { create: vi.fn() },
  stockMovement: { create: vi.fn() },
  activityLog: { create: vi.fn() },
}))

vi.mock('@/lib/infrastructure/prisma', () => ({
  prisma: { $transaction: (work: (store: unknown) => Promise<unknown>) => work(fakeStore) },
}))

import { registerMember } from '@/lib/memberships/use-cases/register-member'
import { renewMembership } from '@/lib/memberships/use-cases/renew-membership'
import { createRepositories } from '@/lib/infrastructure/repositories'

const repos = createRepositories(fakeStore as never)

function settingsFor(overrides: Record<string, string | null> = {}) {
  const values: Record<string, string | null> = {
    LOCKER_FEE_PER_MONTH: '100000',
    LOCKER_TOTAL_COUNT: '5',
    ...overrides,
  }
  fakeStore.appSetting.findUnique.mockImplementation(async ({ where }: { where: { key: string } }) => {
    const value = values[where.key]
    return value === undefined || value === null ? null : { value }
  })
}

function resetMocks() {
  vi.clearAllMocks()
  fakeStore.shift.findFirst.mockResolvedValue({ id: 'shift-1' })
  fakeStore.membershipPlan.findUnique.mockResolvedValue({
    id: 'plan-1',
    name: 'Gói quý',
    price: '300000',
    durationMonths: 3,
    isActive: true,
  })
  fakeStore.customer.create.mockResolvedValue({
    id: 'cust-1', fullName: 'Nguyễn Văn A', phone: null, type: 'MEMBER',
  })
  fakeStore.customer.findFirst.mockResolvedValue(null)
  fakeStore.customer.findUnique.mockResolvedValue({
    id: 'cust-1', fullName: 'Nguyễn Văn A', phone: '0900000000', type: 'MEMBER',
  })
  fakeStore.membership.create.mockResolvedValue({
    id: 'mem-1', startsAt: new Date('2026-08-10'), expiresAt: new Date('2026-11-10'), status: 'ACTIVE',
  })
  fakeStore.membership.findFirst.mockResolvedValue(null)
  fakeStore.membership.findMany.mockResolvedValue([])
  fakeStore.membershipHold.findFirst.mockResolvedValue(null)
  fakeStore.invoice.create.mockResolvedValue({ id: 'inv-1' })
  fakeStore.payment.create.mockResolvedValue({ id: 'pay-1' })
  settingsFor()
}

describe('registerMember với locker', () => {
  beforeEach(resetMocks)

  it('thu thêm dịch vụ Locker = số tháng gói × phí tháng và ghi hasLocker', async () => {
    const result = await registerMember({
      staffId: 'staff-1',
      fullName: 'Nguyễn Văn A',
      planId: 'plan-1',
      paymentMethod: 'CASH',
      locker: true,
    }, repos)

    expect(result.ok).toBe(true)
    expect(fakeStore.membership.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ hasLocker: true }),
      include: { plan: true },
    })

    const invoiceCall = fakeStore.invoice.create.mock.calls[0][0]
    expect(invoiceCall.data.grandTotal).toBe(600000)
    expect(invoiceCall.data.subtotal).toBe(600000)
    expect(invoiceCall.data.items.create).toHaveLength(2)
    expect(invoiceCall.data.items.create[0]).toMatchObject({
      type: 'MEMBERSHIP_FEE',
      unitPrice: 300000,
      total: 300000,
    })
    expect(invoiceCall.data.items.create[1]).toMatchObject({
      type: 'SERVICE',
      description: 'Dịch vụ Locker (3 tháng)',
      quantity: 3,
      unitPrice: 100000,
      subtotal: 300000,
      total: 300000,
      metadata: expect.objectContaining({
        kind: 'LOCKER',
        membershipId: 'mem-1',
        lockerMonths: 3,
        lockerFeePerMonth: 100000,
      }),
    })
    expect(fakeStore.payment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: 'MEMBERSHIP', grandTotal: 600000 }),
    })
    expect(fakeStore.customer.update).toHaveBeenCalledWith({
      where: { id: 'cust-1' },
      data: { totalSpent: { increment: 600000 } },
    })
    expect(fakeStore.membership.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ hasLocker: true, status: 'ACTIVE' }),
    }))
  })

  it('trả LOCKER_FULL khi hết tủ', async () => {
    settingsFor({ LOCKER_TOTAL_COUNT: '1' })
    fakeStore.membership.findMany.mockResolvedValue([{ customerId: 'cust-other' }])
    const result = await registerMember({
      staffId: 'staff-1',
      fullName: 'Nguyễn Văn A',
      planId: 'plan-1',
      paymentMethod: 'CASH',
      locker: true,
    }, repos)
    expect(result).toEqual({ ok: false, error: { code: 'LOCKER_FULL' } })
    expect(fakeStore.customer.create).not.toHaveBeenCalled()
  })

  it('trả LOCKER_FEE_NOT_CONFIGURED khi chưa cấu hình phí locker', async () => {
    settingsFor({ LOCKER_FEE_PER_MONTH: null })
    const result = await registerMember({
      staffId: 'staff-1',
      fullName: 'Nguyễn Văn A',
      planId: 'plan-1',
      paymentMethod: 'CASH',
      locker: true,
    }, repos)
    expect(result).toEqual({ ok: false, error: { code: 'LOCKER_FEE_NOT_CONFIGURED' } })
  })

  it('không chọn locker vẫn đăng ký được khi chưa cấu hình phí locker', async () => {
    settingsFor({ LOCKER_FEE_PER_MONTH: null, LOCKER_TOTAL_COUNT: null })
    const result = await registerMember({
      staffId: 'staff-1',
      fullName: 'Nguyễn Văn A',
      planId: 'plan-1',
      paymentMethod: 'CASH',
      locker: false,
    }, repos)
    expect(result.ok).toBe(true)
    expect(fakeStore.membership.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ hasLocker: false }),
      include: { plan: true },
    })
    const invoiceCall = fakeStore.invoice.create.mock.calls[0][0]
    expect(invoiceCall.data.grandTotal).toBe(300000)
    expect(invoiceCall.data.items.create).toHaveLength(1)
  })
})

describe('renewMembership với locker', () => {
  beforeEach(resetMocks)

  it('tính phí locker theo tháng gói mới và loại trừ khách khi đếm tủ', async () => {
    fakeStore.membership.findFirst.mockResolvedValue({
      id: 'mem-old', customerId: 'cust-1', planId: 'plan-1',
      startsAt: new Date('2026-08-07'), expiresAt: new Date('2026-09-07'), status: 'ACTIVE',
    })
    const result = await renewMembership({
      staffId: 'staff-1',
      customerId: 'cust-1',
      planId: 'plan-1',
      paymentMethod: 'CASH',
      paidAt: new Date('2026-08-10'),
      locker: true,
    }, repos)

    expect(result.ok).toBe(true)
    expect(fakeStore.membership.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ hasLocker: true }),
      include: { plan: true },
    })
    expect(fakeStore.membership.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ hasLocker: true, customerId: { not: 'cust-1' } }),
    }))
    const invoiceCall = fakeStore.invoice.create.mock.calls[0][0]
    expect(invoiceCall.data.grandTotal).toBe(600000)
    expect(invoiceCall.data.items.create).toHaveLength(2)
    expect(invoiceCall.data.items.create[1]).toMatchObject({
      type: 'SERVICE',
      quantity: 3,
      unitPrice: 100000,
      total: 300000,
    })
    expect(fakeStore.payment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: 'MEMBERSHIP', grandTotal: 600000 }),
    })
  })

  it('không tính phí locker khi khách không thuê', async () => {
    const result = await renewMembership({
      staffId: 'staff-1',
      customerId: 'cust-1',
      planId: 'plan-1',
      paymentMethod: 'CASH',
      paidAt: new Date('2026-08-10'),
    }, repos)
    expect(result.ok).toBe(true)
    const invoiceCall = fakeStore.invoice.create.mock.calls[0][0]
    expect(invoiceCall.data.grandTotal).toBe(300000)
    expect(invoiceCall.data.items.create).toHaveLength(1)
  })

  it('không thuê locker vẫn gia hạn được khi chưa cấu hình phí locker', async () => {
    settingsFor({ LOCKER_FEE_PER_MONTH: null, LOCKER_TOTAL_COUNT: null })
    const result = await renewMembership({
      staffId: 'staff-1',
      customerId: 'cust-1',
      planId: 'plan-1',
      paymentMethod: 'CASH',
      paidAt: new Date('2026-08-10'),
      locker: false,
    }, repos)
    expect(result.ok).toBe(true)
    expect(fakeStore.membership.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ hasLocker: false }),
      include: { plan: true },
    })
    const invoiceCall = fakeStore.invoice.create.mock.calls[0][0]
    expect(invoiceCall.data.grandTotal).toBe(300000)
    expect(invoiceCall.data.items.create).toHaveLength(1)
  })

  it('chặn gia hạn khi hội viên đang bảo lưu', async () => {
    fakeStore.membershipHold.findFirst.mockResolvedValue({
      id: 'hold-1',
      resumeAt: new Date('2026-12-01T00:00:00Z'),
    })
    const result = await renewMembership({
      staffId: 'staff-1',
      customerId: 'cust-1',
      planId: 'plan-1',
      paymentMethod: 'CASH',
    }, repos)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('MEMBERSHIP_ON_HOLD')
    expect(fakeStore.membership.create).not.toHaveBeenCalled()
  })
})
