// ── Use-case: renewMembership — gia hạn hội viên ─────
import { err, ok } from '@/lib/shared/result'
import type { DomainError, Result } from '@/lib/shared/result'
import { runInTransaction } from '@/lib/infrastructure/db-helpers'
import type { Repositories } from '@/lib/infrastructure/repositories'
import { repositories } from '@/lib/infrastructure/repositories'
import type { HttpErrorInfo } from '@/lib/infrastructure/api-helpers'
import type { CreateInvoiceLineInput } from '@/lib/invoicing/ports'
import { generateInvoiceNo } from '@/lib/invoicing'
import { calculateRenewalPeriod } from '../helpers'
import { resolveLockerAddon } from './locker-addon'
import type { PaymentMethod } from '@/types'

export interface RenewMembershipInput {
  staffId: string
  customerId: string
  planId: string
  paymentMethod: PaymentMethod
  paidAt?: Date
  notes?: string
  locker?: boolean
}

export interface RenewMembershipResult {
  membershipId: string
  invoiceId: string
  membershipPaymentId: string
  startsAt: Date
  expiresAt: Date
}

export async function renewMembership(
  input: RenewMembershipInput,
  deps: Repositories = repositories
): Promise<Result<RenewMembershipResult>> {
  const {
    staffId,
    customerId,
    planId,
    paymentMethod,
    paidAt = new Date(),
    notes,
    locker = false,
  } = input
  const now = new Date()

  // Validation trước transaction → return err
  const [customer, plan, latestMembership, openShift, activeHold] = await Promise.all([
    deps.customer.findById(customerId),
    deps.membershipPlan.findById(planId),
    deps.membership.findLatest(customerId),
    deps.shift.findOpenIdForStaff(staffId),
    deps.membership.findActiveHold(customerId, now),
  ])

  if (!customer) return err('CUSTOMER_NOT_FOUND')
  if (!openShift) return err('SHIFT_REQUIRED')
  if (!plan || !plan.isActive) return err('PLAN_NOT_FOUND')
  if (activeHold) return err('MEMBERSHIP_ON_HOLD', activeHold.resumeAt.toISOString())

  const { startsAt, expiresAt } = calculateRenewalPeriod(
    latestMembership,
    plan.durationMonths,
    paidAt
  )
  const capacityNow = new Date()

  const result = await runInTransaction(async (tx) => {
    let lockerFee = 0
    let lockerFeePerMonth = 0
    if (locker) {
      // Loại trừ khách đang giữ locker: gia hạn giữ chỗ cũ, không chiếm thêm tủ
      const addon = await resolveLockerAddon(tx, {
        durationMonths: plan.durationMonths,
        now: capacityNow,
        excludeCustomerId: customer.id,
      })
      lockerFee = addon.lockerFee
      lockerFeePerMonth = addon.lockerFeePerMonth
    }

    const membership = await tx.membership.create({
      customerId: customer.id,
      planId: plan.id,
      startsAt,
      expiresAt,
      status: 'ACTIVE',
      hasLocker: locker,
    })

    const planPrice = Number(plan.price)
    const totalAmount = planPrice + lockerFee

    const lines: CreateInvoiceLineInput[] = [
      {
        type: 'MEMBERSHIP_FEE',
        description: `Phí hội viên - ${plan.name}`,
        quantity: 1,
        unitPrice: planPrice,
        subtotal: planPrice,
        discountAmount: 0,
        total: planPrice,
        metadata: {
          membershipId: membership.id,
          planId: plan.id,
          startsAt: startsAt.toISOString(),
          expiresAt: expiresAt.toISOString(),
        },
      },
    ]

    if (locker) {
      lines.push({
        type: 'SERVICE',
        description: `Dịch vụ Locker (${plan.durationMonths} tháng)`,
        quantity: plan.durationMonths,
        unitPrice: lockerFeePerMonth,
        subtotal: lockerFee,
        discountAmount: 0,
        total: lockerFee,
        metadata: {
          kind: 'LOCKER',
          membershipId: membership.id,
          lockerMonths: plan.durationMonths,
          lockerFeePerMonth,
        },
      })
    }

    const invoice = await tx.billing.createPaidInvoice({
      invoiceNo: generateInvoiceNo('MEM'),
      customerId: customer.id,
      shiftId: openShift.id,
      staffId,
      paidAt,
      notes,
      subtotal: totalAmount,
      discountTotal: 0,
      grandTotal: totalAmount,
      lines,
    })

    const membershipPayment = await tx.billing.createMembershipPayment({
      customerId: customer.id,
      membershipId: membership.id,
      planId: plan.id,
      invoiceId: invoice.id,
      shiftId: openShift.id,
      staffId,
      amount: totalAmount,
      paymentMethod,
      paidAt,
      notes,
    })

    // Gia hạn: đổi khách sang MEMBER + cộng chi tiêu
    await tx.customer.addSpend(customer.id, totalAmount, true)

    await tx.audit.append({
      userId: staffId,
      action: 'MEMBERSHIP_RENEW',
      entityType: 'Membership',
      entityId: membership.id,
      details: {
        customerId: customer.id,
        invoiceId: invoice.id,
        membershipPaymentId: membershipPayment.id,
        planId: plan.id,
        startsAt: startsAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
        hasLocker: locker,
        lockerFee,
      },
    })

    return { membershipId: membership.id, invoiceId: invoice.id, membershipPaymentId: membershipPayment.id }
  }, locker ? { isolationLevel: 'Serializable' } : undefined)

  if (!result.ok) return result
  const value = result.value
  return ok({
    ...value,
    startsAt,
    expiresAt,
  })
}

export function mapRenewMembershipError(error: DomainError): HttpErrorInfo {
  switch (error.code) {
    case 'CUSTOMER_NOT_FOUND':
      return { code: 'CUSTOMER_NOT_FOUND', message: 'Không tìm thấy khách hàng', status: 404 }
    case 'SHIFT_REQUIRED':
      return { code: 'SHIFT_REQUIRED', message: 'Cần mở ca trước khi gia hạn hội viên', status: 409 }
    case 'PLAN_NOT_FOUND':
      return { code: 'PLAN_NOT_FOUND', message: 'Gói hội viên không tồn tại hoặc đã ngừng dùng', status: 404 }
    case 'MEMBERSHIP_ON_HOLD':
      return {
        code: 'MEMBERSHIP_ON_HOLD',
        message: 'Hội viên đang bảo lưu. Vui lòng huỷ bảo lưu trước khi gia hạn.',
        status: 409,
      }
    case 'LOCKER_FEE_NOT_CONFIGURED':
      return { code: 'LOCKER_FEE_NOT_CONFIGURED', message: 'Chưa cấu hình phí dịch vụ locker', status: 400 }
    case 'LOCKER_FULL':
      return { code: 'LOCKER_FULL', message: 'Hết locker trống', status: 409 }
    default:
      return { code: 'UNKNOWN', message: 'Lỗi máy chủ', status: 500 }
  }
}
