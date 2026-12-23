// ── Reversing stock cho invoice items — dùng chung void + edit ─────
import type { Repositories } from '@/lib/infrastructure/repositories'

export interface StockReverseItemRef {
  id: string
  type: string
  productId: string | null
  quantity?: number
  stockMovements: Array<{
    id: string
    productId: string | null
    quantity: number
  }>
}

/**
 * Hoàn tồn kho cho item hoá đơn:
 * - Dòng có StockMovement SALE gắn item → đảo ngược từng movement.
 * - Dòng PRODUCT không có movement (bán kèm đã trừ kho trước khi checkout) →
 *   hoàn theo đúng quantity của item (tránh double-deduct/leak tồn).
 */
export async function reverseInvoiceItemStock(
  tx: Repositories,
  input: {
    items: StockReverseItemRef[]
    shiftId: string
    staffId: string
    reason: string
  }
): Promise<number> {
  let reversedQuantity = 0

  for (const item of input.items) {
    if (item.stockMovements.length > 0) {
      for (const movement of item.stockMovements) {
        const productId = movement.productId ?? item.productId
        if (!productId) continue
        const returnQty = Math.abs(movement.quantity)
        if (returnQty <= 0) continue
        await tx.billing.reverseStock({
          invoiceItemId: item.id,
          productId,
          shiftId: input.shiftId,
          staffId: input.staffId,
          quantity: returnQty,
          reason: input.reason,
        })
        reversedQuantity += returnQty
      }
      continue
    }

    if (item.type !== 'PRODUCT' || !item.productId) continue
    const returnQty = Math.abs(Number(item.quantity ?? 0))
    if (!Number.isFinite(returnQty) || returnQty <= 0) continue
    await tx.billing.reverseStock({
      invoiceItemId: item.id,
      productId: item.productId,
      shiftId: input.shiftId,
      staffId: input.staffId,
      quantity: returnQty,
      reason: input.reason,
    })
    reversedQuantity += returnQty
  }

  return reversedQuantity
}
