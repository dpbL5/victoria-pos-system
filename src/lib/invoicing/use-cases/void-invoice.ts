// ── Use-case: voidInvoice — huỷ hoá đơn đã thanh toán ─────
import type { DomainError, Result } from '@/lib/shared/result'
import { fail, runInTransaction } from '@/lib/infrastructure/db-helpers'
import type { Repositories } from '@/lib/infrastructure/repositories'
import type { HttpErrorInfo } from '@/lib/infrastructure/api-helpers'
import { recalculateClosedShift } from './reconcile-closed-shift'
import { reverseInvoiceItemStock } from './reverse-invoice-item-stock'

type JsonRecord = Record<string, unknown>

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonRecord
    : null
}

export interface VoidInvoiceInput {
  invoiceId: string
  staffId: string
  reason?: string
}

export interface VoidInvoiceResult {
  invoiceId: string
  invoiceNo: string
  status: 'CANCELLED'
  reversedStockItems: number
  cancelledMemberships: number
  reversedHolds: number
}

/**
 * Huỷ (void) một hoá đơn đã thanh toán.
 *
 * 1. Hoàn trả tồn kho — tạo StockMovement VOID để đảo ngược các lần SALE
 *    (cả items của hoá đơn PAID lẫn các DRAFT invoice đã merge).
 * 2. Hoá đơn phí hội viên: loại bỏ hiệu lực kỳ hội viên (Membership → CANCELLED)
 *    và trừ lại phần tổng chi đã cộng khi đăng ký/gia hạn.
 * 3. Đánh dấu hoá đơn thành CANCELLED.
 * 4. Ghi nhật ký kiểm toán.
 *
 * Không tạo payment hoàn trả, không hoàn tiền mặt.
 * Báo cáo doanh thu tự lọc các payment từ hoá đơn CANCELLED.
 */
// Không nhận deps: Repositories vì toàn bộ logic nằm trong transaction —
// repos được inject bởi runInTransaction. Unit test gọi trực tiếp runVoidInvoice
// với fake repositories (xem src/lib/__tests__/void-invoice.test.ts).
export async function voidInvoice(
  input: VoidInvoiceInput
): Promise<Result<VoidInvoiceResult>> {
  return runInTransaction((tx) => runVoidInvoice(tx, input))
}

/**
 * Thân transaction — tách riêng để unit test với fake repositories.
 * Lỗi validation trong tx dùng fail() → throw RollbackSignal → rollback.
 */
export async function runVoidInvoice(
  tx: Repositories,
  input: VoidInvoiceInput
): Promise<VoidInvoiceResult> {
  const { invoiceId, staffId, reason } = input

  const invoice = await tx.billing.findVoidTarget(invoiceId)
  if (!invoice) fail('INVOICE_NOT_FOUND')
  if (invoice.status !== 'PAID') fail('INVOICE_NOT_VOIDABLE')
  if (!invoice.shiftId) fail('SHIFT_CLOSED')
  if (invoice.items.some((item) => item.type === 'DEPOSIT')) fail('DEPOSIT_INVOICE_VOID_UNSUPPORTED')
  if (invoice.sessionId && invoice.items.some((item) => item.type === 'DEPOSIT_APPLIED')) {
    const booking = await tx.booking!.findForSession(invoice.sessionId)
    if (booking && booking.depositRefundedAmount > 0) fail('BOOKING_DEPOSIT_REFUND_VOID_UNSUPPORTED')
  }

  const correctionShiftId = invoice.shiftId
  const actorName = invoice.staff?.fullName ?? staffId
  const note = reason
    ? `Huỷ hoá đơn ${invoice.invoiceNo} bởi ${actorName}: ${reason}`
    : `Huỷ hoá đơn ${invoice.invoiceNo} bởi ${actorName}`
  const timestamp = new Date().toISOString()

  // 1. Hoàn trả tồn kho cho hàng hoá đã bán (đảo ngược StockMovement SALE,
  // hoặc hoàn theo quantity cho dòng bán kèm không có movement liên kết)
  let reversedStockItems = 0
  let reversedDeposit = 0
  for (const item of invoice.items) {
    if (item.type === 'DEPOSIT_APPLIED') {
      const metadata = asRecord(item.metadata)
      const bookingId = typeof metadata?.bookingId === 'string' ? metadata.bookingId : null
      const amount = Math.abs(Number(item.total ?? 0))
      if (bookingId && amount > 0) {
        const reversed = await tx.booking!.reverseDeposit(bookingId, amount)
        if (!reversed.count) fail('BOOKING_DEPOSIT_STALE')
        reversedDeposit += amount
      }
    }
  }
  reversedStockItems += await reverseInvoiceItemStock(tx, {
    items: invoice.items,
    shiftId: correctionShiftId,
    staffId,
    reason: note,
  })

  // 1b. Hoàn trả tồn kho cho DRAFT invoice đã merge vào hoá đơn này
  if (invoice.sessionId) {
    const draftItems = await tx.billing.findMergedDraftItems(invoice.sessionId, invoice.invoiceNo)
    reversedStockItems += await reverseInvoiceItemStock(tx, {
      items: draftItems,
      shiftId: correctionShiftId,
      staffId,
      reason: note,
    })
  }

  // 2. Hoá đơn phí hội viên: loại bỏ hiệu lực kỳ hội viên + trừ lại tổng chi đã cộng.
  // Hoá đơn phí bảo lưu (metadata.kind=MEMBERSHIP_HOLD) → đảo ngược bảo lưu, KHÔNG cancel membership.
  const holdIds = invoice.items
    .map((item) => {
      if (item.type !== 'MEMBERSHIP_FEE') return null
      const metadata = asRecord(item.metadata)
      if (!metadata || metadata.kind !== 'MEMBERSHIP_HOLD') return null
      return typeof metadata.holdId === 'string' ? metadata.holdId : null
    })
    .filter((id): id is string => id !== null)

  let cancelledMemberships = 0
  let reversedHolds = 0
  if (holdIds.length > 0) {
    const now = new Date()
    for (const holdId of holdIds) {
      const reversed = await tx.membership.reverseHoldOnVoid(holdId, now, staffId)
      if (!reversed.count) fail('HOLD_NOT_VOIDABLE')
      reversedHolds += 1
    }
  } else {
    for (const membershipId of invoice.membershipIds) {
      const cancelled = await tx.membership.cancel(membershipId)
      if (!cancelled.count) fail('MEMBERSHIP_NOT_CANCELLABLE')
      cancelledMemberships += 1
    }
  }
  if ((cancelledMemberships > 0 || reversedHolds > 0) && invoice.customerId) {
    // Bù trừ phần đã cộng ở registerMember/renewMembership/holdMembership (addSpend nhận số âm)
    await tx.customer.addSpend(invoice.customerId, -invoice.grandTotal)
  }

  // 3. Hoá đơn giờ chơi: trả người chơi về chưa thu, hoàn remainingCount,
  // mở lại phiên nếu đã COMPLETED, hoàn tổng giờ/chi tiêu của khách
  const playItems = invoice.items.filter((item) => item.type === 'PLAY_TIME')
  let restoredPlayers = 0
  let reopenedSession = false
  if (playItems.length > 0) {
    const billedPlayerIds = new Set<string>()
    let customerPlayHours: number | null = null
    let customerPlaySpent: number | null = null
    let checkoutCount = 1

    for (const item of playItems) {
      const metadata = asRecord(item.metadata)
      if (!metadata) continue
      if (Array.isArray(metadata.playerPricing)) {
        for (const entry of metadata.playerPricing) {
          const player = asRecord(entry)
          if (player && typeof player.id === 'string') billedPlayerIds.add(player.id)
        }
      }
      const customerPlay = asRecord(metadata.customerPlay)
      if (customerPlay) {
        const hours = Number(customerPlay.hours)
        const spent = Number(customerPlay.spent)
        if (Number.isFinite(hours)) customerPlayHours = hours
        if (Number.isFinite(spent)) customerPlaySpent = spent
      }
      const count = Number(metadata.checkoutCount)
      if (Number.isFinite(count) && count > 0) checkoutCount = count
    }

    if (invoice.sessionId) {
      const session = await tx.session.findByIdWithPlayers(invoice.sessionId)
      if (session && session.status !== 'CANCELLED') {
        const groupCounts = new Map<string, number>()
        const playerIdsToRestore: string[] = []
        for (const group of session.pricingGroups) {
          for (const player of group.players) {
            if (!billedPlayerIds.has(player.id) || !player.checkedOutAt) continue
            playerIdsToRestore.push(player.id)
            groupCounts.set(group.id, (groupCounts.get(group.id) ?? 0) + 1)
          }
        }

        if (playerIdsToRestore.length > 0) {
          await tx.session.clearPlayersCheckedOut(playerIdsToRestore)
          for (const [groupId, count] of groupCounts) {
            await tx.session.incrementGroupRemaining(groupId, count)
          }
          restoredPlayers = playerIdsToRestore.length
        }

        if (session.status === 'COMPLETED') {
          const totalGroupPlayers = session.pricingGroups.reduce(
            (sum, group) => sum + group.playerCount,
            0
          )
          const restoredRemaining = session.pricingGroups.reduce(
            (sum, group) => sum + group.remainingCount + (groupCounts.get(group.id) ?? 0),
            0
          )
          await tx.session.update(session.id, {
            status: 'ACTIVE',
            endTime: null,
            pausedAt: null,
            playerCount: totalGroupPlayers > 0 ? totalGroupPlayers : Math.max(restoredRemaining, checkoutCount),
            totalHours: null,
            subtotal: null,
            discountAmount: 0,
            totalAmount: null,
            promotionRuleId: null,
            promotionName: null,
            promotionDiscountType: null,
            promotionDiscountValue: null,
          })
          for (const group of session.pricingGroups) {
            const remaining = group.remainingCount + (groupCounts.get(group.id) ?? 0)
            if (remaining > 0) {
              await tx.session.updatePricingGroup(group.id, {
                hourlyRate: 0,
                pricingRuleId: null,
                pricingSnapshot: null,
              })
            }
          }
          reopenedSession = true
        }
      }
    }

    if (invoice.customerId) {
      let hoursToReverse = customerPlayHours
      let spentToReverse = customerPlaySpent
      if (hoursToReverse == null) {
        let baseHours = 0
        for (const item of playItems) {
          const metadata = asRecord(item.metadata)
          const entries = metadata && Array.isArray(metadata.playerPricing)
            ? metadata.playerPricing
            : []
          if (entries.length > 0) {
            for (const entry of entries) {
              const player = asRecord(entry)
              const hours = player ? Number(player.totalHours) : NaN
              if (Number.isFinite(hours)) baseHours += hours
            }
          } else {
            baseHours += Math.abs(Number(item.quantity))
          }
        }
        hoursToReverse = baseHours * checkoutCount
      }
      if (spentToReverse == null) {
        const depositApplied = invoice.items
          .filter((item) => item.type === 'DEPOSIT_APPLIED')
          .reduce((sum, item) => sum + Math.abs(Number(item.total ?? 0)), 0)
        spentToReverse = invoice.grandTotal + depositApplied
      }
      if (
        Number.isFinite(hoursToReverse)
        && Number.isFinite(spentToReverse)
        && (hoursToReverse !== 0 || spentToReverse !== 0)
      ) {
        await tx.customer.recordPlay(invoice.customerId, {
          hours: -(Math.round(hoursToReverse * 100) / 100),
          spent: -spentToReverse,
        })
      }
    }
  }

  // 4. Đánh dấu hoá đơn là CANCELLED
  const notes = invoice.notes
    ? `${invoice.notes}\n\n${note} (${timestamp})`
    : `${note} (${timestamp})`
  await tx.billing.markInvoiceCancelled(invoiceId, notes)

  // 5. Ghi nhật ký hoạt động
  await tx.audit.append({
    userId: staffId,
    action: 'INVOICE_VOID',
    entityType: 'Invoice',
    entityId: invoiceId,
    details: {
      invoiceNo: invoice.invoiceNo,
      statusBefore: invoice.status,
      statusAfter: 'CANCELLED',
      grandTotal: invoice.grandTotal,
      reversedStockItems,
      reversedDeposit,
      cancelledMemberships,
      reversedHolds,
      membershipIds: invoice.membershipIds,
      restoredPlayers,
      reopenedSession,
      reason: reason ?? null,
      shiftId: correctionShiftId,
      actorName,
    },
  })

  await recalculateClosedShift(tx, {
    shiftId: correctionShiftId,
    staffId,
    actorName,
    invoiceNo: invoice.invoiceNo,
    sourceAction: 'INVOICE_VOID',
    reason: reason ?? null,
  })

  return {
    invoiceId,
    invoiceNo: invoice.invoiceNo,
    status: 'CANCELLED',
    reversedStockItems,
    cancelledMemberships,
    reversedHolds,
  }
}

export function mapVoidInvoiceError(error: DomainError): HttpErrorInfo {
  switch (error.code) {
    case 'INVOICE_NOT_FOUND':
      return { code: 'INVOICE_NOT_FOUND', message: 'Không tìm thấy hoá đơn', status: 404 }
    case 'INVOICE_NOT_VOIDABLE':
      return { code: 'INVOICE_NOT_VOIDABLE', message: 'Chỉ có thể huỷ hoá đơn đã thanh toán (trạng thái PAID)', status: 409 }
    case 'DEPOSIT_INVOICE_VOID_UNSUPPORTED':
      return { code: 'DEPOSIT_INVOICE_VOID_UNSUPPORTED', message: 'Không thể huỷ giao dịch cọc ở phiên bản hiện tại', status: 409 }
    case 'BOOKING_DEPOSIT_STALE':
      return { code: 'BOOKING_DEPOSIT_STALE', message: 'Số dư cọc đã thay đổi. Tải lại hóa đơn rồi thử lại.', status: 409 }
    case 'BOOKING_DEPOSIT_REFUND_VOID_UNSUPPORTED':
      return { code: 'BOOKING_DEPOSIT_REFUND_VOID_UNSUPPORTED', message: 'Không thể huỷ hoá đơn sau khi phần cọc dư đã được hoàn', status: 409 }
    case 'MEMBERSHIP_NOT_CANCELLABLE':
      return { code: 'MEMBERSHIP_NOT_CANCELLABLE', message: 'Kỳ hội viên không còn hiệu lực hoặc đã bị huỷ trước đó', status: 409 }
    case 'HOLD_NOT_VOIDABLE':
      return { code: 'HOLD_NOT_VOIDABLE', message: 'Không thể huỷ hoá đơn bảo lưu đã kết thúc hoặc đã huỷ trước đó', status: 409 }
    case 'SHIFT_CLOSED':
      return { code: 'SHIFT_CLOSED', message: 'Hoá đơn chưa gán ca thanh toán, không thể ghi nhận hoàn trả.', status: 409 }
    default:
      return { code: 'SERVER_ERROR', message: 'Lỗi máy chủ', status: 500 }
  }
}
