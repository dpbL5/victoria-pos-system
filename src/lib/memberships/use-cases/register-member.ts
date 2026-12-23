// ── Use-case: registerMember — đăng ký hội viên mới (transaction 5 bảng) ─────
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

export interface RegisterMemberInput {
  staffId: string
  fullName: string
  phone?: string | null
  planId: string
  paymentMethod: PaymentMethod
  paidAt?: Date
  notes?: string
  locker?: boolean
}

export interface RegisterMemberResult {
  customer: { id: string; fullName: string; phone: string | null; type: 'MEMBER' }
  membership: { id: string; startsAt: Date; expiresAt: Date; status: 'ACTIVE' | 'CANCELLED' }
  invoiceId: string
  membershipPaymentId: string
}

export async function registerMember(
  input: RegisterMemberInput,
  deps: Repositories = repositories
): Promise<Result<RegisterMemberResult>> {
  const {
    staffId,
    fullName,
    phone,
    planId,
    paymentMethod,
    paidAt = new Date(),
    notes,
    locker = false,
  } = input

  // Validation trước transaction → return err
  const [plan, openShift] = await Promise.all([
    deps.membershipPlan.findById(planId),
    deps.shift.findOpenIdForStaff(staffId),
  ])
  if (!openShift) return err('SHIFT_REQUIRED')
  if (!plan || !plan.isActive) return err('PLAN_NOT_FOUND')

  // ── Idempotency: chặn đăng ký trùng theo SĐT (chống double-submit) ──
  // Hội viên đăng ký bắt buộc có SĐT — nếu SĐT đã tồn tại cho khách chưa bị xoá, từ chối.
  if (phone?.trim()) {
    const existingByPhone = await deps.customer.findByPhone(phone.trim())
    if (existingByPhone) {
      return err('CUSTOMER_ALREADY_EXISTS')
    }
  }

  const { startsAt, expiresAt } = calculateRenewalPeriod(null, plan.durationMonths, paidAt)
  const capacityNow = new Date()

  const result = await runInTransaction(async (tx) => {
    let lockerFee = 0
    let lockerFeePerMonth = 0
    if (locker) {
      const addon = await resolveLockerAddon(tx, {
        durationMonths: plan.durationMonths,
        now: capacityNow,
      })
      lockerFee = addon.lockerFee
      lockerFeePerMonth = addon.lockerFeePerMonth
    }

    const customer = await tx.customer.create({
      fullName,
      phone: phone || null,
      type: 'MEMBER',
    })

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

    await tx.customer.addSpend(customer.id, totalAmount)

    await tx.audit.append({
      userId: staffId,
      action: 'MEMBERSHIP_REGISTER',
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

    return { customer, membership, invoiceId: invoice.id, membershipPaymentId: membershipPayment.id }
  }, locker ? { isolationLevel: 'Serializable' } : undefined)

  if (!result.ok) return result
  const value = result.value
  return ok({
    customer: {
      id: value.customer.id,
      fullName: value.customer.fullName,
      phone: value.customer.phone,
      type: 'MEMBER',
    },
    membership: value.membership,
    invoiceId: value.invoiceId,
    membershipPaymentId: value.membershipPaymentId,
  })
}

export function mapRegisterMemberError(error: DomainError): HttpErrorInfo {
  switch (error.code) {
    case 'SHIFT_REQUIRED':
      return { code: 'SHIFT_REQUIRED', message: 'Cần mở ca trước khi đăng ký hội viên', status: 409 }
    case 'PLAN_NOT_FOUND':
      return { code: 'PLAN_NOT_FOUND', message: 'Gói hội viên không tồn tại hoặc đã ngừng dùng', status: 404 }
    case 'CUSTOMER_ALREADY_EXISTS':
      return { code: 'CUSTOMER_ALREADY_EXISTS', message: 'Số điện thoại này đã được đăng ký hội viên', status: 409 }
    case 'LOCKER_FEE_NOT_CONFIGURED':
      return { code: 'LOCKER_FEE_NOT_CONFIGURED', message: 'Chưa cấu hình phí dịch vụ locker', status: 400 }
    case 'LOCKER_FULL':
      return { code: 'LOCKER_FULL', message: 'Hết locker trống', status: 409 }
    default:
      return { code: 'UNKNOWN', message: 'Lỗi máy chủ', status: 500 }
  }
}
