// ── Recalculate đối soát ca đã đóng sau khi sửa/hủy hóa đơn ─────
import type { Repositories } from '@/lib/infrastructure/repositories'

export type ClosedShiftCorrectionSource = 'INVOICE_EDIT' | 'INVOICE_VOID'

export interface RecalculateClosedShiftInput {
  shiftId: string
  staffId: string
  actorName: string
  invoiceNo: string
  sourceAction: ClosedShiftCorrectionSource
  reason?: string | null
}

export interface RecalculateClosedShiftResult {
  adjusted: boolean
  expectedCash?: number
  cashDifference?: number
}

/**
 * Ca đã đóng lưu expectedCash/cashDifference dạng snapshot. Khi chứng từ của ca
 * bị sửa/hủy, tính lại từ Payment hiện tại (invoice CANCELLED bị loại) và giữ
 * nguyên closingCash thực đếm — có audit before/after trong cùng transaction.
 */
export async function recalculateClosedShift(
  tx: Repositories,
  input: RecalculateClosedShiftInput
): Promise<RecalculateClosedShiftResult> {
  const shift = await tx.shift.findByIdForClose(input.shiftId)
  if (!shift || shift.status !== 'CLOSED' || shift.closingCash == null) {
    return { adjusted: false }
  }

  const closingCash = Number(shift.closingCash)
  if (!Number.isFinite(closingCash)) return { adjusted: false }

  const expectedCash = await tx.shift.calculateExpectedCash(input.shiftId)
  const cashDifference = closingCash - expectedCash
  const beforeExpected = shift.expectedCash != null ? Number(shift.expectedCash) : null
  const beforeDifference = shift.cashDifference != null ? Number(shift.cashDifference) : null

  if (beforeExpected === expectedCash && beforeDifference === cashDifference) {
    return { adjusted: false, expectedCash, cashDifference }
  }

  await tx.shift.updateReconciliation(input.shiftId, { expectedCash, cashDifference })

  await tx.audit.append({
    userId: input.staffId,
    action: 'SHIFT_RECONCILIATION_CORRECTION',
    entityType: 'Shift',
    entityId: input.shiftId,
    details: {
      invoiceNo: input.invoiceNo,
      sourceAction: input.sourceAction,
      reason: input.reason ?? null,
      closingCash,
      before: { expectedCash: beforeExpected, cashDifference: beforeDifference },
      after: { expectedCash, cashDifference },
      actorName: input.actorName,
    },
  })

  return { adjusted: true, expectedCash, cashDifference }
}
