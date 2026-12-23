// ── Precalc tiền giờ chơi ngay tại client ────────────────────────────────
// Adapter mỏng gọi `pricePlayers` — cùng hàm thuần với quote server. Dữ liệu
// đã có sẵn trong session row (snapshot bảng giá + pause từng người) nên drawer
// hiện tiền ngay khi mở thay vì chờ `/checkout-preview`.
// Server vẫn là nguồn chân lý: quote server ghi đè khi về.
//
// Import từ module lá (checkout-quote-core) chứ không qua barrel `@/lib/sessions`
// để không kéo prisma vào bundle client.

import { pricePlayers, type PricedPlayerRow } from '@/lib/sessions/checkout-quote-core'
import type { PromotionSnapshot } from '@/lib/promotion-calculation'
import type {
  SegmentPricingRule,
  SegmentPromotion,
} from '@/lib/sessions/pricing-segments'
import type { DayType, PlayTimeQuote } from '@/types'

export interface PrecalcRule {
  id?: string
  name: string
  ratePerHour: number
  tiers: { minHours: number; ratePerHour: number }[]
  hourFrom?: number
  hourTo?: number | null
  daysOfWeek?: number[]
  dayType?: DayType | null
  effectiveFrom?: string | null
  effectiveTo?: string | null
  createdAt?: string | null
}

export interface PrecalcPromotion extends PromotionSnapshot {
  hourFrom?: number
  hourTo?: number | null
  daysOfWeek?: number[]
  dayType?: DayType | null
  effectiveFrom?: string | null
  effectiveTo?: string | null
}

export interface PrecalcPlayer {
  id: string
  name: string | null
  pausedAt: string | null
  totalPausedSeconds: number
  /** Bảng giá áp cho người này — snapshot của group, hoặc bảng chọn tại checkout */
  rule: PrecalcRule
}

export interface PrecalcInput {
  startTime: string
  /** Thời điểm chốt tiền — precalc chỉ chạy khi đã chốt (frozenAt) */
  endTime: string
  promotion: PrecalcPromotion | null
  players: PrecalcPlayer[]
  /** Các bảng giá ứng viên để fallback ngoài khung giờ của rule đã chọn */
  candidateRules?: PrecalcRule[]
  /** Pause session-level — fallback cho phiên 1 người cũ chưa đồng bộ pause xuống player */
  sessionPause: { pausedAt: string | null; totalPausedSeconds: number }
}

export type PrecalcQuote = Pick<
  PlayTimeQuote,
  'totalHours' | 'subtotal' | 'discountAmount' | 'grandTotal' | 'playerPricing'
>

function toSegmentRule(rule: PrecalcRule, fallbackId: string): SegmentPricingRule {
  return {
    ruleId: rule.id ?? fallbackId,
    ruleName: rule.name,
    hourlyRate: rule.ratePerHour,
    tiers: rule.tiers,
    hourFrom: rule.hourFrom,
    hourTo: rule.hourTo,
    daysOfWeek: rule.daysOfWeek,
    dayType: rule.dayType,
    effectiveFrom: rule.effectiveFrom ?? null,
    effectiveTo: rule.effectiveTo ?? null,
    createdAt: rule.createdAt ?? null,
  }
}

/** Trả null khi không đủ dữ liệu để tính chắc chắn — caller fallback về quote server. */
export function precalcPlayTime(input: PrecalcInput): PrecalcQuote | null {
  const candidateRules: SegmentPricingRule[] = (input.candidateRules ?? []).map((rule, index) =>
    toSegmentRule(rule, `candidate-${index}`)
  )
  const players: PricedPlayerRow[] = input.players.map((player, index) => {
    const segmentRule = toSegmentRule(player.rule, `player-rule-${index}`)
    return {
      id: player.id,
      name: player.name,
      pausedAt: player.pausedAt ? new Date(player.pausedAt) : null,
      totalPausedSeconds: player.totalPausedSeconds,
      hourlyRate: segmentRule.hourlyRate,
      tiers: segmentRule.tiers,
      ruleId: segmentRule.ruleId,
      ruleName: segmentRule.ruleName,
      hourFrom: segmentRule.hourFrom,
      hourTo: segmentRule.hourTo,
      daysOfWeek: segmentRule.daysOfWeek,
      dayType: segmentRule.dayType,
      effectiveFrom: segmentRule.effectiveFrom,
      effectiveTo: segmentRule.effectiveTo,
      createdAt: segmentRule.createdAt,
    }
  })

  const priced = pricePlayers({
    startTime: new Date(input.startTime),
    endTime: new Date(input.endTime),
    players,
    promotion: (input.promotion as SegmentPromotion | PromotionSnapshot | null) ?? null,
    candidateRules,
    sessionPause: {
      pausedAt: input.sessionPause.pausedAt ? new Date(input.sessionPause.pausedAt) : null,
      totalPausedSeconds: input.sessionPause.totalPausedSeconds,
    },
  })
  if (!priced) return null

  return {
    totalHours: priced.totalHours,
    subtotal: priced.subtotal,
    discountAmount: priced.discountAmount,
    grandTotal: priced.grandTotal,
    playerPricing: priced.playerPricing,
  }
}
