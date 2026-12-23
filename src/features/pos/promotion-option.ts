import type { DayType, PromotionSnapshot } from '@/types'
import { money } from './format'

export interface PromotionOption extends PromotionSnapshot {
  hourFrom?: number
  hourTo?: number | null
  daysOfWeek?: number[]
  dayType?: DayType | null
  effectiveFrom?: string
  effectiveTo?: string | null
  isActive?: boolean
}

export function formatPromotionOption(promotion: PromotionSnapshot): string {
  if (promotion.discountType === 'PERCENT' || promotion.discountType === 'PERCENT_PLAY_TIME') {
    return `${promotion.name} · Giảm ${promotion.discountValue}%`
  }
  if (promotion.discountType === 'FIXED_PER_HOUR') {
    return `${promotion.name} · Giảm ${money(promotion.discountValue)}/giờ`
  }
  return `${promotion.name} · Giảm ${money(promotion.discountValue)}`
}
