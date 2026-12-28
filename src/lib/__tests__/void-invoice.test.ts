import { describe, it, expect, vi } from 'vitest'

// Mock prisma singleton — test runVoidInvoice trực tiếp với fake repositories,
// không chạy transaction thật (không cần database).
vi.mock('@/lib/infrastructure/prisma', () => ({ prisma: {} }))

import { runVoidInvoice, type VoidInvoiceInput } from '@/lib/invoicing/use-cases/void-invoice'
import { RollbackSignal } from '@/lib/infrastructure/db-helpers'
import type { Repositories } from '@/lib/infrastructure/repositories'
import type { VoidInvoiceTarget, VoidInvoiceItemRef } from '@/lib/invoicing/ports'

function makeInvoice(overrides: Partial<VoidInvoiceTarget> = {}): VoidInvoiceTarget {
  return {
    id: 'inv-1',
    invoiceNo: 'INV-20260807-0001',
    grandTotal: 150000,
    status: 'PAID',
    notes: null,
    shiftId: 'shift-1',
    sessionId: 'session-1',
    customerId: 'cust-1',
    membershipIds: [],
    items: [
      {
        id: 'item-1',
        type: 'PRODUCT',
        productId: 'prod-1',
        quantity: 2,
        stockMovements: [
          { id: 'sm-1', productId: 'prod-1', quantity: 2 },
        ],
      },
    ],
    staff: { fullName: 'Nhân viên A' },
    ...overrides,
  }
}

function makeRepositories(overrides: Partial<Repositories['billing']> = {}): Repositories {
  return {
    billing: {
      findVoidTarget: vi.fn(async () => makeInvoice()),
      findMergedDraftItems: vi.fn(async (): Promise<VoidInvoiceItemRef[]> => []),
      reverseStock: vi.fn(async () => {}),
      markInvoiceCancelled: vi.fn(async () => {}),
      createPaidInvoice: vi.fn(async () => ({ id: 'inv-x', invoiceNo: 'INV-X' })),
      createPayment: vi.fn(async () => ({ id: 'pay-x' })),
      createMembershipPayment: vi.fn(async () => ({ id: 'mp-x' })),

      createInvoiceItem: vi.fn(async () => ({ id: 'item-x' })),
      updateInvoiceTotals: vi.fn(async () => {}),
      findByIdForEdit: vi.fn(async () => null),
      deleteInvoiceItems: vi.fn(async () => {}),
      deletePayments: vi.fn(async () => {}),
      updateInvoiceFinancials: vi.fn(async () => {}),
      findByIdWithDetails: vi.fn(),
      findByIdForDelete: vi.fn(),
      countLinkedTransactions: vi.fn(async () => ({ payments: 0, stockMovements: 0 })),
      deleteInvoiceWithItems: vi.fn(async () => {}),
      findInvoicesByCustomer: vi.fn(),
      countPaidBySession: vi.fn(async () => 0),
      ...overrides,
    },
    audit: {
      append: vi.fn(async () => {}),
      findMany: vi.fn(),
    },
    membership: {
      findLatest: vi.fn(async () => null),
      findActive: vi.fn(async () => null),
      findById: vi.fn(),
      create: vi.fn(),
      cancel: vi.fn(async () => ({ count: 1 })),
      findManyByCustomer: vi.fn(),
      updateExpiresAt: vi.fn(),
      findActiveHold: vi.fn(async () => null),
      findHoldByMembership: vi.fn(),
      findHoldById: vi.fn(),
      createHold: vi.fn(),
      cancelHold: vi.fn(),
      setHoldInvoice: vi.fn(),
      reverseHoldOnVoid: vi.fn(async () => ({ count: 1 })),
      shiftFutureMemberships: vi.fn(),
      countLockerHolders: vi.fn(),
      listLockerHolders: vi.fn(),
    },
    membershipPlan: { findById: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), countUsage: vi.fn(), delete: vi.fn() },
    customer: { findById: vi.fn(), findByIdIncludingDeleted: vi.fn(), findByIdWithCount: vi.fn(), create: vi.fn(), findMany: vi.fn(), update: vi.fn(), softDelete: vi.fn(), addSpend: vi.fn(), recordPlay: vi.fn(), findByPhone: vi.fn(), countWalkInsBetween: vi.fn() },
    shift: {
      findOpenForStaff: vi.fn(),
      findOpenIdForStaff: vi.fn(),
      findOpenOperational: vi.fn(),
      findByIdForClose: vi.fn(),
      calculateExpectedCash: vi.fn(),
      markParticipantsLeft: vi.fn(),
      upsertToolCloseCount: vi.fn(),
      upsertToolOpenCount: vi.fn(),
      close: vi.fn(),
      upsertParticipant: vi.fn(),
      findByIdOrThrow: vi.fn(),
      createWithLead: vi.fn(),
      findByIdWithToolStats: vi.fn(),
      findByIdAccess: vi.fn(),
      findByIdForStaff: vi.fn(),
      findManyWithCount: vi.fn(),
      findByIdExport: vi.fn(),
      adjustCashDifference: vi.fn(),
      updateReconciliation: vi.fn(),
    },
    pricing: {
      findApplicableRule: vi.fn(),
      findByIdWithTiers: vi.fn(),
      findManyByIdsWithTiers: vi.fn(async () => []),
      getApplicableRules: vi.fn(),
      countApplicable: vi.fn(),
      countAll: vi.fn(),
      findOverlapping: vi.fn(),
      findManyWithTiers: vi.fn(),
      findById: vi.fn(),
      createWithTiers: vi.fn(),
      update: vi.fn(),
      deleteTiersByRule: vi.fn(),
      createTiers: vi.fn(),
      delete: vi.fn(),
    },
    promotions: {
      findAvailable: vi.fn(),
      findAvailableById: vi.fn(),
      findOverlapping: vi.fn(),
      findMany: vi.fn(),
      findById: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    settings: { get: vi.fn(), getNumeric: vi.fn(), upsert: vi.fn(), getWithLabel: vi.fn(), findAll: vi.fn() },
    session: {
      findByIdForCheckout: vi.fn(),
      findByIdWithCustomer: vi.fn(),
      findActiveByCustomer: vi.fn(),
      findMany: vi.fn(),
      findPlayDaysByCustomer: vi.fn(async () => []),
      findSellItemTotals: vi.fn(async () => ({})),
      findSellItems: vi.fn(async () => []),
      addSellItem: vi.fn(async () => {}),
      updateSellItemQuantity: vi.fn(async () => {}),
      removeSellItems: vi.fn(async () => {}),
      clearSellItems: vi.fn(async () => {}),
      countCreatedBetween: vi.fn(async () => 0),
      createWithRefs: vi.fn(),
      createPricingGroup: vi.fn(async () => ({ id: 'group-1' })),
      createPlayersForGroup: vi.fn(async () => {}),
      updatePricingGroup: vi.fn(),
      update: vi.fn(),
      decrementGroupRemaining: vi.fn(),
      incrementGroupRemaining: vi.fn(async () => ({ remainingCount: 1 })),
      sumRemainingPlayers: vi.fn(),
      findByIdWithPlayers: vi.fn(),
      findPlayersForPause: vi.fn(),
      pausePlayer: vi.fn(),
      resumePlayer: vi.fn(),
      pausePlayersForSession: vi.fn(),
      resumePlayersForSession: vi.fn(),
      renamePlayer: vi.fn(),
      markPlayersCheckedOut: vi.fn(),
      clearPlayersCheckedOut: vi.fn(async () => {}),
      movePlayersToGroup: vi.fn(async () => {}),
    },
    product: {
      findManyByIds: vi.fn(),
      findByIdForSale: vi.fn(),
      decrementStockIfAvailable: vi.fn(),
      recordSaleMovement: vi.fn(),
      findStockMovements: vi.fn(async () => []),
      findManyForAdmin: vi.fn(),
      findByIdAdmin: vi.fn(),
      createWithInitialStock: vi.fn(),
      applyStockMovement: vi.fn(),
      deactivate: vi.fn(),
      delete: vi.fn(),
      countUsage: vi.fn(),
    },
    cashflow: {
      create: vi.fn(),
      findById: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      list: vi.fn(async () => ({ entries: [], total: 0, page: 1, pageSize: 10 })),
      summarize: vi.fn(),
    },
    user: { findByUsername: vi.fn(), findById: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), findActiveOpenShiftParticipants: vi.fn(), countActiveAdminsExcluding: vi.fn() },
    role: { findMany: vi.fn(), findById: vi.fn(), findByKey: vi.fn(), create: vi.fn(), update: vi.fn(), countUsers: vi.fn(), detachUsers: vi.fn(), remove: vi.fn() },
    tool: { findMany: vi.fn(), findById: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    student: { findMany: vi.fn(), findById: vi.fn(), findByIdIncludingDeleted: vi.fn(), create: vi.fn(), update: vi.fn(), softDelete: vi.fn() },
    lesson: { replaceStudents: vi.fn(), findManyBetween: vi.fn(), findById: vi.fn(), findBySeries: vi.fn(), findUpcomingByStudent: vi.fn(), findPastByStudent: vi.fn(), create: vi.fn(), update: vi.fn(), cancel: vi.fn(), setGoogleEventId: vi.fn(), deleteFutureBySeries: vi.fn(), countLessonsByStudent: vi.fn(), findByClass: vi.fn(async () => []), deleteMany: vi.fn(async () => 0), upsertAttendance: vi.fn(), setStudentNote: vi.fn(), lastNotesByStudent: vi.fn(async () => []) },
    lessonSeries: { replaceStudents: vi.fn(), findById: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    lessonClass: { findMany: vi.fn(), findById: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), findUpcomingLessons: vi.fn(), heldLessonCounts: vi.fn(async () => ({})), classesOfStudents: vi.fn(async () => []), replaceStudents: vi.fn() },
    calendarSync: { summary: vi.fn(), getMapping: vi.fn(), setMapping: vi.fn(), remapPrimary: vi.fn(), enqueue: vi.fn(), pending: vi.fn(), list: vi.fn(), finish: vi.fn(), retry: vi.fn(), acquire: vi.fn(), release: vi.fn(), reconnectRequired: vi.fn() },
    googleCalendar: { exchangeCode: vi.fn(), refresh: vi.fn(), encrypt: vi.fn(), decrypt: vi.fn(), listCalendars: vi.fn(), putEvent: vi.fn(), deleteEvent: vi.fn(), instance: vi.fn() },
    calendarConnection: { findByUser: vi.fn(async () => null), findById: vi.fn(async () => null), listReady: vi.fn(async () => []), upsertForUser: vi.fn(), updateToken: vi.fn(), delete: vi.fn() },
    reporting: {
      getDashboardData: vi.fn(),
      getRevenueData: vi.fn(),
      getRevenueExportRows: vi.fn(),
      getSessionExportRows: vi.fn(),
      getShiftDayGroups: vi.fn(),
      getShiftRevenue: vi.fn(),
      getShiftRevenues: vi.fn(),
      getTrends: vi.fn(),
      getTopProducts: vi.fn(),
    },
  }
}

async function expectVoidError(
  repos: Repositories,
  input: VoidInvoiceInput,
  code: string
) {
  let caught: RollbackSignal | null = null
  try {
    await runVoidInvoice(repos, input)
  } catch (error) {
    if (error instanceof RollbackSignal) caught = error
    else throw error
  }
  expect(caught?.error.code).toBe(code)
}

const input: VoidInvoiceInput = { invoiceId: 'inv-1', staffId: 'staff-1', reason: 'Ghi nhầm' }

describe('runVoidInvoice', () => {
  it('trả INVOICE_NOT_FOUND khi hoá đơn không tồn tại', async () => {
    const repos = makeRepositories({ findVoidTarget: vi.fn(async () => null) })
    await expectVoidError(repos, input, 'INVOICE_NOT_FOUND')
    expect(repos.billing.findVoidTarget).toHaveBeenCalledWith('inv-1')
  })

  it('trả INVOICE_NOT_VOIDABLE khi hoá đơn không phải PAID', async () => {
    const repos = makeRepositories({
      findVoidTarget: vi.fn(async () => makeInvoice({ status: 'DRAFT' })),
    })
    await expectVoidError(repos, input, 'INVOICE_NOT_VOIDABLE')
  })

  it('trả SHIFT_CLOSED khi hoá đơn không gán ca', async () => {
    const repos = makeRepositories({
      findVoidTarget: vi.fn(async () => makeInvoice({ shiftId: null })),
    })
    await expectVoidError(repos, input, 'SHIFT_CLOSED')
  })

  it('hoàn trả tồn kho, đánh dấu CANCELLED và ghi audit khi thành công', async () => {
    const repos = makeRepositories()
    const result = await runVoidInvoice(repos, input)

    expect(result).toEqual({
      invoiceId: 'inv-1',
      invoiceNo: 'INV-20260807-0001',
      status: 'CANCELLED',
      reversedStockItems: 2,
      cancelledMemberships: 0,
      reversedHolds: 0,
    })

    // reverseStock: 1 lần cho item của hoá đơn PAID
    expect(repos.billing.reverseStock).toHaveBeenCalledTimes(1)
    expect(repos.billing.reverseStock).toHaveBeenCalledWith({
      invoiceItemId: 'item-1',
      productId: 'prod-1',
      shiftId: 'shift-1',
      staffId: 'staff-1',
      quantity: 2,
      reason: 'Huỷ hoá đơn INV-20260807-0001 bởi Nhân viên A: Ghi nhầm',
    })

    expect(repos.billing.markInvoiceCancelled).toHaveBeenCalledTimes(1)
    const [, notes] = (repos.billing.markInvoiceCancelled as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(notes).toContain('Huỷ hoá đơn INV-20260807-0001 bởi Nhân viên A: Ghi nhầm')

    expect(repos.audit.append).toHaveBeenCalledTimes(1)
    const auditCall = (repos.audit.append as ReturnType<typeof vi.fn>).mock.calls[0][0]
    expect(auditCall.action).toBe('INVOICE_VOID')
    expect(auditCall.entityId).toBe('inv-1')
    expect(auditCall.details).toMatchObject({
      invoiceNo: 'INV-20260807-0001',
      statusBefore: 'PAID',
      statusAfter: 'CANCELLED',
      grandTotal: 150000,
      reversedStockItems: 2,
      reason: 'Ghi nhầm',
      shiftId: 'shift-1',
    })
  })

  it('hoàn trả tồn kho cho cả DRAFT invoice đã merge', async () => {
    const repos = makeRepositories({
      findMergedDraftItems: vi.fn(async (): Promise<VoidInvoiceItemRef[]> => [
        {
          id: 'item-draft',
          type: 'PRODUCT',
          productId: 'prod-2',
          quantity: 1,
          stockMovements: [{ id: 'sm-2', productId: 'prod-2', quantity: 1 }],
        },
      ]),
    })
    const result = await runVoidInvoice(repos, input)

    expect(result.reversedStockItems).toBe(3)
    expect(repos.billing.findMergedDraftItems).toHaveBeenCalledWith('session-1', 'INV-20260807-0001')
    expect(repos.billing.reverseStock).toHaveBeenCalledTimes(2)
    // Lần 2 là item từ draft
    expect(repos.billing.reverseStock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        invoiceItemId: 'item-draft',
        productId: 'prod-2',
        quantity: 1,
      })
    )
  })

  it('không tạo reverseStock khi hoá đơn không có sản phẩm', async () => {
    const repos = makeRepositories({
      findVoidTarget: vi.fn(async () =>
        makeInvoice({
          items: [{ id: 'item-2', type: 'SERVICE', productId: null, quantity: 1, stockMovements: [] }],
        })
      ),
    })
    const result = await runVoidInvoice(repos, input)
    expect(result.reversedStockItems).toBe(0)
    expect(repos.billing.reverseStock).not.toHaveBeenCalled()
  })

  it('huỷ hoá đơn phí hội viên: loại bỏ hiệu lực kỳ + trừ tổng chi + audit', async () => {
    const repos = makeRepositories({
      findVoidTarget: vi.fn(async () =>
        makeInvoice({
          sessionId: null,
          grandTotal: 500000,
          membershipIds: ['mem-1'],
          items: [
            { id: 'item-mem', type: 'MEMBERSHIP_FEE', productId: null, quantity: 1, stockMovements: [] },
          ],
        })
      ),
    })
    const result = await runVoidInvoice(repos, input)

    expect(result.cancelledMemberships).toBe(1)
    expect(repos.membership.cancel).toHaveBeenCalledWith('mem-1')
    expect(repos.customer.addSpend).toHaveBeenCalledWith('cust-1', -500000)

    const auditCall = (repos.audit.append as ReturnType<typeof vi.fn>).mock.calls[0][0]
    expect(auditCall.details).toMatchObject({
      cancelledMemberships: 1,
      membershipIds: ['mem-1'],
    })
  })

  it('void hoá đơn phí bảo lưu: đảo ngược bảo lưu, không cancel membership', async () => {
    const repos = makeRepositories({
      findVoidTarget: vi.fn(async () =>
        makeInvoice({
          sessionId: null,
          grandTotal: 300000,
          membershipIds: ['mem-1'],
          items: [{
            id: 'item-hold',
            type: 'MEMBERSHIP_FEE',
            productId: null,
            quantity: 3,
            metadata: { kind: 'MEMBERSHIP_HOLD', holdId: 'hold-1', membershipId: 'mem-1' },
            stockMovements: [],
          }],
        })
      ),
    })
    const result = await runVoidInvoice(repos, input)

    expect(result.reversedHolds).toBe(1)
    expect(result.cancelledMemberships).toBe(0)
    expect(repos.membership.reverseHoldOnVoid).toHaveBeenCalledWith(
      'hold-1',
      expect.any(Date),
      'staff-1'
    )
    expect(repos.membership.cancel).not.toHaveBeenCalled()
    expect(repos.customer.addSpend).toHaveBeenCalledWith('cust-1', -300000)
    const auditCall = (repos.audit.append as ReturnType<typeof vi.fn>).mock.calls[0][0]
    expect(auditCall.details).toMatchObject({ reversedHolds: 1, cancelledMemberships: 0 })
  })

  it('rollback HOLD_NOT_VOIDABLE khi bảo lưu đã kết thúc/đã huỷ', async () => {
    const repos = makeRepositories({
      findVoidTarget: vi.fn(async () =>
        makeInvoice({
          sessionId: null,
          grandTotal: 300000,
          membershipIds: ['mem-1'],
          items: [{
            id: 'item-hold',
            type: 'MEMBERSHIP_FEE',
            productId: null,
            quantity: 3,
            metadata: { kind: 'MEMBERSHIP_HOLD', holdId: 'hold-1', membershipId: 'mem-1' },
            stockMovements: [],
          }],
        })
      ),
    })
    repos.membership.reverseHoldOnVoid = vi.fn(async () => ({ count: 0 }))

    await expectVoidError(repos, input, 'HOLD_NOT_VOIDABLE')
    expect(repos.billing.markInvoiceCancelled).not.toHaveBeenCalled()
    expect(repos.customer.addSpend).not.toHaveBeenCalled()
  })

  it('hoá đơn thường không đụng tới kỳ hội viên', async () => {
    const repos = makeRepositories()
    await runVoidInvoice(repos, input)

    expect(repos.membership.cancel).not.toHaveBeenCalled()
    expect(repos.customer.addSpend).not.toHaveBeenCalled()
  })

  it('rollback khi kỳ hội viên đã bị huỷ trước đó', async () => {
    const repos = makeRepositories({
      findVoidTarget: vi.fn(async () =>
        makeInvoice({
          membershipIds: ['mem-1'],
          items: [
            { id: 'item-mem', type: 'MEMBERSHIP_FEE', productId: null, quantity: 1, stockMovements: [] },
          ],
        })
      ),
    })
    repos.membership.cancel = vi.fn(async () => ({ count: 0 }))

    await expectVoidError(repos, input, 'MEMBERSHIP_NOT_CANCELLABLE')
    expect(repos.billing.markInvoiceCancelled).not.toHaveBeenCalled()
    expect(repos.customer.addSpend).not.toHaveBeenCalled()
  })

  it('ca đã đóng: void hoá đơn tính lại đối soát và ghi audit điều chỉnh', async () => {
    const repos = makeRepositories()
    repos.shift.findByIdForClose = vi.fn(async () => ({
      id: 'shift-1',
      status: 'CLOSED',
      staffId: 'staff-1',
      participants: [],
      closingCash: 100_000,
      expectedCash: 50_000,
      cashDifference: 50_000,
    }))
    repos.shift.calculateExpectedCash = vi.fn(async () => 0)

    await runVoidInvoice(repos, input)

    expect(repos.shift.updateReconciliation).toHaveBeenCalledWith('shift-1', {
      expectedCash: 0,
      cashDifference: 100_000,
    })
    const actions = (repos.audit.append as ReturnType<typeof vi.fn>).mock.calls.map(
      (call) => call[0].action
    )
    expect(actions).toContain('SHIFT_RECONCILIATION_CORRECTION')
  })

  it('void hoá đơn nhiều người (thu trước): trả người về chưa thu + hoàn remainingCount + hoàn tổng khách', async () => {
    const repos = makeRepositories({
      findVoidTarget: vi.fn(async () =>
        makeInvoice({
          items: [{
            id: 'item-play',
            type: 'PLAY_TIME',
            productId: null,
            quantity: 1,
            metadata: {
              playerPricing: [{ id: 'p1', totalHours: 1, total: 60_000 }],
              checkoutCount: 1,
              customerPlay: { hours: 1, spent: 60_000 },
            },
            stockMovements: [],
          }],
          grandTotal: 60_000,
        })
      ),
    })
    repos.session.findByIdWithPlayers = vi.fn(async () => ({
      id: 'session-1',
      status: 'ACTIVE',
      pricingGroups: [{
        id: 'group-1',
        playerCount: 2,
        remainingCount: 1,
        players: [
          { id: 'p1', checkedOutAt: new Date('2026-08-07T12:00:00Z') },
          { id: 'p2', checkedOutAt: null },
        ],
      }],
    }) as never)

    await runVoidInvoice(repos, input)

    expect(repos.session.clearPlayersCheckedOut).toHaveBeenCalledWith(['p1'])
    expect(repos.session.incrementGroupRemaining).toHaveBeenCalledWith('group-1', 1)
    expect(repos.session.update).not.toHaveBeenCalled()
    expect(repos.customer.recordPlay).toHaveBeenCalledWith('cust-1', {
      hours: -1,
      spent: -60_000,
    })
  })

  it('void hoá đơn chốt cuối: mở lại phiên COMPLETED, reset snapshot giá và playerCount', async () => {
    const repos = makeRepositories({
      findVoidTarget: vi.fn(async () =>
        makeInvoice({
          items: [{
            id: 'item-play',
            type: 'PLAY_TIME',
            productId: null,
            quantity: 2,
            metadata: {
              playerPricing: [{ id: 'p1' }, { id: 'p2' }],
              checkoutCount: 2,
              customerPlay: { hours: 2, spent: 100_000 },
            },
            stockMovements: [],
          }],
          grandTotal: 100_000,
        })
      ),
    })
    repos.session.findByIdWithPlayers = vi.fn(async () => ({
      id: 'session-1',
      status: 'COMPLETED',
      playerCount: 0,
      pricingGroups: [{
        id: 'group-1',
        playerCount: 2,
        remainingCount: 0,
        hourlyRate: 50_000,
        pricingRuleId: 'rule-1',
        pricingSnapshot: { ruleId: 'rule-1', name: 'Giờ thường', ratePerHour: 50_000, tiers: [] },
        players: [
          { id: 'p1', checkedOutAt: new Date('2026-08-07T12:00:00Z') },
          { id: 'p2', checkedOutAt: new Date('2026-08-07T12:00:00Z') },
        ],
      }],
    }) as never)

    await runVoidInvoice(repos, input)

    expect(repos.session.clearPlayersCheckedOut).toHaveBeenCalledWith(['p1', 'p2'])
    expect(repos.session.incrementGroupRemaining).toHaveBeenCalledWith('group-1', 2)
    expect(repos.session.update).toHaveBeenCalledWith(
      'session-1',
      expect.objectContaining({
        status: 'ACTIVE',
        endTime: null,
        playerCount: 2,
        totalAmount: null,
        promotionRuleId: null,
      })
    )
    expect(repos.session.updatePricingGroup).toHaveBeenCalledWith(
      'group-1',
      expect.objectContaining({ hourlyRate: 0, pricingRuleId: null, pricingSnapshot: null })
    )
    expect(repos.customer.recordPlay).toHaveBeenCalledWith('cust-1', {
      hours: -2,
      spent: -100_000,
    })
  })

  it('dòng PRODUCT từ bán kèm không có StockMovement → hoàn tồn theo quantity của item', async () => {
    const repos = makeRepositories({
      findVoidTarget: vi.fn(async () =>
        makeInvoice({
          items: [{
            id: 'item-sell',
            type: 'PRODUCT',
            productId: 'prod-3',
            quantity: 2,
            stockMovements: [],
          }],
        })
      ),
    })

    const result = await runVoidInvoice(repos, input)

    expect(result.reversedStockItems).toBe(2)
    expect(repos.billing.reverseStock).toHaveBeenCalledWith(
      expect.objectContaining({
        invoiceItemId: 'item-sell',
        productId: 'prod-3',
        quantity: 2,
      })
    )
  })
})
