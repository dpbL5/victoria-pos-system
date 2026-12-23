// ── Per-player pricing — pure leaf, client-safe ─────────────────────────
import type { PromotionSnapshot } from '@/lib/promotion-calculation'
import {
  calculateSegmentedPlayerPrice,
  type PlayPricingSegment,
  type SegmentPricingRule,
  type SegmentPromotion,
} from './pricing-segments'

// ── Tính tiền giờ chơi theo từng người chơi (checkout per-player) ──

export interface PlayerPricingParams {
  startTime: Date
  endTime: Date
  /** Giây tạm dừng riêng của player — played time = elapsed − paused */
  pausedSeconds: number
  hourlyRate: number
  tiers: { minHours: number; ratePerHour: number }[]
  promotion: PromotionSnapshot | null
  /** Rule đã chọn của nhóm — ưu tiên trong khung giờ của nó */
  selectedRule?: SegmentPricingRule | null
  /** Tất cả rule có thể fallback ngoài khung giờ của rule đã chọn */
  candidateRules?: SegmentPricingRule[]
  /** Promotion có khung giờ/ngày hiệu lực để chỉ giảm đúng đoạn */
  promotionSchedule?: SegmentPromotion | null
}

export interface PlayerPricingResult {
  /** Played time riêng (giờ, đã trừ pause) */
  totalHours: number
  /** Tiền giờ chơi riêng (tiered subtotal) */
  subtotal: number
  /** Khuyến mại riêng (clamp theo subtotal) */
  promotionDiscount: number
  /** Số tiền người chơi này phải trả cho giờ chơi */
  grandTotal: number
  pausedSeconds: number
  /** Chi tiết từng đoạn giá theo khung giờ (nếu có) */
  segments: PlayPricingSegment[]
  /** Tên các bảng giá đã áp */
  pricingRuleName?: string
}

/**
 * Tính tiền giờ chơi cho 1 người chơi — pure function (không deps).
 * Khi checkout từng người: gọi hàm này cho từng player, cộng tổng lại.
 * Toàn bộ phép chia đoạn nằm trong `pricing-segments` để server quote và
 * client precalc dùng chung đúng một cách tính.
 */
export function calculatePlayerPrice(params: PlayerPricingParams): PlayerPricingResult {
  const fallbackRule: SegmentPricingRule = {
    ruleId: 'legacy-rule',
    ruleName: '',
    hourlyRate: params.hourlyRate,
    tiers: params.tiers,
  }
  const selectedRule = params.selectedRule ?? fallbackRule
  const candidateRules = params.candidateRules && params.candidateRules.length > 0
    ? params.candidateRules
    : [selectedRule]

  const outcome = calculateSegmentedPlayerPrice({
    startTime: params.startTime,
    endTime: params.endTime,
    pausedSeconds: params.pausedSeconds,
    selectedRule,
    candidateRules,
    promotion: params.promotionSchedule ?? params.promotion,
  })

  if (!outcome.ok) {
    throw new Error(outcome.error.code)
  }

  const result = outcome.value
  return {
    totalHours: result.totalHours,
    subtotal: result.subtotal,
    promotionDiscount: result.promotionDiscount,
    grandTotal: result.grandTotal,
    pausedSeconds: result.pausedSeconds,
    segments: result.segments,
    pricingRuleName: result.pricingRuleName,
  }
}
