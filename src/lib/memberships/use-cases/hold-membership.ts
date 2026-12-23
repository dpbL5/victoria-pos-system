// ── Use-case: holdMembership — bảo lưu hội viên (1 lần/kỳ hạn, 1-3 tháng) ─────
import { err, ok } from '@/lib/shared/result'
import type { DomainError, Result } from '@/lib/shared/result'
import { fail, runInTransaction } from '@/lib/infrastructure/db-helpers'
import type { Repositories } from '@/lib/infrastructure/repositories'
import { repositories } from '@/lib/infrastructure/repositories'
import type { HttpErrorInfo } from '@/lib/infrastructure/api-helpers'
import { generateInvoiceNo } from '@/lib/invoicing'
import { SETTING_KEYS } from '@/lib/settings/ports'
import {
  HOLD_MAX_MONTHS,
  HOLD_MIN_MONTHS,
  calculateEarlyCancelExpiresAt,
  calculateHoldPeriod,
} from '../helpers'
import type { PaymentMethod } from '@/types'

export interface HoldMembershipInput {
  staffId: string
  membershipId: string
  months: number
  paymentMethod: PaymentMethod
  notes?: string
  /** Thời điểm bắt đầu bảo lưu — chỉ dùng cho test, mặc định now */
  at?: Date
}

export interface HoldMembershipResult {
  holdId: string
  membershipId: string
  invoiceId: string
  membershipPaymentId: string
  expiresAt: Date
  resumeAt: Date
  totalFee: number
}

export async function holdMembership(
  input: HoldMembershipInput,
  deps: Repositories = repositories
): Promise<Result<HoldMembershipResult>> {
  const { staffId, membershipId, months, paymentMethod, notes } = input

  if (!Number.isInteger(months) || months < HOLD_MIN_MONTHS || months > HOLD_MAX_MONTHS) {
    return err('HOLD_MONTHS_INVALID')
  }

  // Validation trước transaction → return err
  const [membership, openShift] = await Promise.all([
    deps.membership.findById(membershipId),
    deps.shift.findOpenIdForStaff(staffId),
  ])
  if (!membership) return err('MEMBERSHIP_NOT_FOUND')
  if (!openShift) return err('SHIFT_REQUIRED')
  if (membership.hold) return err('HOLD_ALREADY_USED')

  const result = await runInTransaction(async (tx) => {
    const current = await tx.membership.findById(membershipId)
    if (!current) fail('MEMBERSHIP_NOT_FOUND')
    if (current.hold) fail('HOLD_ALREADY_USED')
    if (current.status !== 'ACTIVE') fail('MEMBERSHIP_NOT_ACTIVE')

    const startedAt = input.at ?? new Date()
    if (current.startsAt > startedAt || current.expiresAt <= startedAt) {
      fail('MEMBERSHIP_NOT_ACTIVE')
    }

    const activeSession = await tx.session.findActiveByCustomer(current.customerId)
    if (activeSession) fail('ACTIVE_SESSION_EXISTS')

    const feeRaw = await tx.settings.get(SETTING_KEYS.MEMBERSHIP_HOLD_FEE_PER_MONTH)
    if (feeRaw === null || feeRaw.trim() === '') fail('HOLD_FEE_NOT_CONFIGURED')
    const feePerMonth = Number(feeRaw)
    if (!Number.isFinite(feePerMonth) || feePerMonth < 0) fail('HOLD_FEE_NOT_CONFIGURED')

    const originalExpiresAt = current.expiresAt
    const { resumeAt, extendedExpiresAt } = calculateHoldPeriod(startedAt, originalExpiresAt, months)
    const totalFee = months * feePerMonth

    const hold = await tx.membership.createHold({
      membershipId,
      customerId: current.customerId,
      months,
      feePerMonth,
      totalFee,
      startedAt,
      resumeAt,
      originalExpiresAt,
      extendedExpiresAt,
      notes: notes || null,
    })

    await tx.membership.updateExpiresAt(membershipId, extendedExpiresAt)
    // Các kỳ đã gia hạn sớm nối sau kỳ này cũng dịch +months để không chồng lấn
    await tx.membership.shiftFutureMemberships(current.customerId, originalExpiresAt, months)

    const invoice = await tx.billing.createPaidInvoice({
      invoiceNo: generateInvoiceNo('HOLD', startedAt),
      customerId: current.customerId,
      shiftId: openShift.id,
      staffId,
      paidAt: startedAt,
      notes,
      subtotal: totalFee,
      discountTotal: 0,
      grandTotal: totalFee,
      lines: [
        {
          type: 'MEMBERSHIP_FEE',
          description: `Phí bảo lưu hội viên (${months} tháng)`,
          quantity: months,
          unitPrice: feePerMonth,
          subtotal: totalFee,
          discountAmount: 0,
          total: totalFee,
          metadata: {
            kind: 'MEMBERSHIP_HOLD',
            holdId: hold.id,
            membershipId,
            months,
            feePerMonth,
            startedAt: startedAt.toISOString(),
            resumeAt: resumeAt.toISOString(),
            originalExpiresAt: originalExpiresAt.toISOString(),
            extendedExpiresAt: extendedExpiresAt.toISOString(),
          },
        },
      ],
    })

    await tx.membership.setHoldInvoice(hold.id, invoice.id)

    const membershipPayment = await tx.billing.createMembershipPayment({
      customerId: current.customerId,
      membershipId,
      planId: current.planId,
      invoiceId: invoice.id,
      shiftId: openShift.id,
      staffId,
      amount: totalFee,
      paymentMethod,
      paidAt: startedAt,
      notes,
    })

    await tx.customer.addSpend(current.customerId, totalFee)

    await tx.audit.append({
      userId: staffId,
      action: 'MEMBERSHIP_HOLD',
      entityType: 'MembershipHold',
      entityId: hold.id,
      details: {
        membershipId,
        customerId: current.customerId,
        months,
        feePerMonth,
        totalFee,
        startedAt: startedAt.toISOString(),
        resumeAt: resumeAt.toISOString(),
        originalExpiresAt: originalExpiresAt.toISOString(),
        extendedExpiresAt: extendedExpiresAt.toISOString(),
        invoiceId: invoice.id,
        membershipPaymentId: membershipPayment.id,
      },
    })

    return {
      holdId: hold.id,
      membershipId,
      invoiceId: invoice.id,
      membershipPaymentId: membershipPayment.id,
      expiresAt: extendedExpiresAt,
      resumeAt,
      totalFee,
    }
  }, { isolationLevel: 'Serializable' })

  if (!result.ok) return result
  return ok(result.value)
}

export interface CancelMembershipHoldInput {
  staffId: string
  membershipId: string
  /** Thời điểm huỷ — chỉ dùng cho test, mặc định now */
  at?: Date
}

export interface CancelMembershipHoldResult {
  membershipId: string
  holdId: string
  expiresAt: Date
  usedMonths: number
  cancelledAt: Date
}

export async function cancelMembershipHold(
  input: CancelMembershipHoldInput,
  deps: Repositories = repositories
): Promise<Result<CancelMembershipHoldResult>> {
  const existing = await deps.membership.findById(input.membershipId)
  if (!existing) return err('MEMBERSHIP_NOT_FOUND')

  const result = await runInTransaction(async (tx) => {
    const current = await tx.membership.findById(input.membershipId)
    if (!current) fail('MEMBERSHIP_NOT_FOUND')
    const hold = await tx.membership.findHoldByMembership(input.membershipId)
    if (!hold) fail('HOLD_NOT_FOUND')

    const cancelledAt = input.at ?? new Date()
    if (hold.cancelledAt) fail('HOLD_ALREADY_CANCELLED')
    if (cancelledAt >= hold.resumeAt) fail('HOLD_ENDED')

    // Không hoàn phí — chỉ tính số tháng tròn thực tế đã bảo lưu
    const { usedMonths, expiresAt } = calculateEarlyCancelExpiresAt(hold, cancelledAt)

    await tx.membership.updateExpiresAt(current.id, expiresAt)
    await tx.membership.cancelHold(hold.id, {
      cancelledAt,
      cancelledBy: input.staffId,
      cancelledExpiresAt: expiresAt,
    })
    await tx.membership.shiftFutureMemberships(
      hold.customerId,
      hold.extendedExpiresAt,
      usedMonths - hold.months
    )

    await tx.audit.append({
      userId: input.staffId,
      action: 'MEMBERSHIP_HOLD_CANCEL',
      entityType: 'MembershipHold',
      entityId: hold.id,
      details: {
        membershipId: current.id,
        customerId: hold.customerId,
        months: hold.months,
        usedMonths,
        startedAt: hold.startedAt.toISOString(),
        resumeAt: hold.resumeAt.toISOString(),
        originalExpiresAt: hold.originalExpiresAt.toISOString(),
        cancelledAt: cancelledAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
      },
    })

    return {
      membershipId: current.id,
      holdId: hold.id,
      expiresAt,
      usedMonths,
      cancelledAt,
    }
  }, { isolationLevel: 'Serializable' })

  if (!result.ok) return result
  return ok(result.value)
}

export function mapHoldMembershipError(error: DomainError): HttpErrorInfo {
  switch (error.code) {
    case 'MEMBERSHIP_NOT_FOUND':
      return { code: 'MEMBERSHIP_NOT_FOUND', message: 'Không tìm thấy kỳ hội viên', status: 404 }
    case 'MEMBERSHIP_NOT_ACTIVE':
      return { code: 'MEMBERSHIP_NOT_ACTIVE', message: 'Chỉ có thể bảo lưu kỳ hội viên đang còn hiệu lực', status: 409 }
    case 'HOLD_ALREADY_USED':
      return { code: 'HOLD_ALREADY_USED', message: 'Kỳ hạn này đã được bảo lưu rồi', status: 409 }
    case 'HOLD_MONTHS_INVALID':
      return { code: 'HOLD_MONTHS_INVALID', message: 'Thời gian bảo lưu phải từ 1 đến 3 tháng', status: 400 }
    case 'HOLD_FEE_NOT_CONFIGURED':
      return { code: 'HOLD_FEE_NOT_CONFIGURED', message: 'Chưa cấu hình phí bảo lưu hội viên', status: 400 }
    case 'SHIFT_REQUIRED':
      return { code: 'SHIFT_REQUIRED', message: 'Cần mở ca trước khi bảo lưu hội viên', status: 409 }
    case 'ACTIVE_SESSION_EXISTS':
      return {
        code: 'ACTIVE_SESSION_EXISTS',
        message: 'Khách đang có phiên chơi chưa kết thúc. Vui lòng checkout trước khi bảo lưu.',
        status: 409,
      }
    default:
      return { code: 'UNKNOWN', message: 'Lỗi máy chủ', status: 500 }
  }
}

export function mapCancelHoldError(error: DomainError): HttpErrorInfo {
  switch (error.code) {
    case 'MEMBERSHIP_NOT_FOUND':
      return { code: 'MEMBERSHIP_NOT_FOUND', message: 'Không tìm thấy kỳ hội viên', status: 404 }
    case 'HOLD_NOT_FOUND':
      return { code: 'HOLD_NOT_FOUND', message: 'Kỳ hạn này chưa được bảo lưu', status: 404 }
    case 'HOLD_ALREADY_CANCELLED':
      return { code: 'HOLD_ALREADY_CANCELLED', message: 'Bảo lưu đã bị huỷ trước đó', status: 409 }
    case 'HOLD_ENDED':
      return { code: 'HOLD_ENDED', message: 'Bảo lưu đã hết thời hạn, không cần huỷ', status: 409 }
    default:
      return { code: 'UNKNOWN', message: 'Lỗi máy chủ', status: 500 }
  }
}
