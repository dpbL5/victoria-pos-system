// ── Chia đoạn tính giá giờ chơi theo khung giờ — pure, client-safe ─────
import {
  calculateTieredSubtotal,
  type PromotionDiscountType,
  type PromotionSnapshot,
} from '@/lib/promotion-calculation'
import { calcHours, getDayType, getVnDay, getVnHour } from '@/lib/shared/utils'
import { err, ok, type Result } from '@/lib/shared/result'
import type { DayType } from '@/types'

const HOUR_MS = 60 * 60 * 1000

export interface SegmentPricingRule {
  ruleId: string
  ruleName: string
  hourlyRate: number
  tiers: { minHours: number; ratePerHour: number }[]
  hourFrom?: number
  hourTo?: number | null
  daysOfWeek?: number[]
  dayType?: DayType | null
  effectiveFrom?: Date | string | null
  effectiveTo?: Date | string | null
  createdAt?: Date | string | null
}

export interface SegmentPromotion extends PromotionSnapshot {
  hourFrom?: number
  hourTo?: number | null
  daysOfWeek?: number[]
  dayType?: DayType | null
  effectiveFrom?: Date | string | null
  effectiveTo?: Date | string | null
}

export interface PlayPricingSegment {
  ruleId: string
  ruleName: string
  startTime: string
  endTime: string
  hours: number
  subtotal: number
  discountAmount: number
  total: number
}

export interface SegmentedPlayerPriceResult {
  totalHours: number
  subtotal: number
  promotionDiscount: number
  grandTotal: number
  pausedSeconds: number
  pricingRuleName: string
  segments: PlayPricingSegment[]
}

interface RawSegment {
  rule: SegmentPricingRule
  start: Date
  end: Date
  hours: number
  promotionEligible: boolean
}

function toMs(value: Date | string | null | undefined): number | null {
  if (value == null) return null
  const ms = value instanceof Date ? value.getTime() : Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function inEffectiveRange(
  schedule: { effectiveFrom?: Date | string | null; effectiveTo?: Date | string | null },
  instantMs: number
): boolean {
  const from = toMs(schedule.effectiveFrom)
  const to = toMs(schedule.effectiveTo)
  if (from != null && instantMs < from) return false
  if (to != null && instantMs > to) return false
  return true
}

function dayMatches(
  schedule: { daysOfWeek?: number[]; dayType?: DayType | null },
  instant: Date
): boolean {
  const days = schedule.daysOfWeek ?? []
  if (days.length > 0) return days.includes(getVnDay(instant))
  if (schedule.dayType) return schedule.dayType === getDayType(instant)
  return true
}

function hourMatches(
  schedule: { hourFrom?: number; hourTo?: number | null },
  instant: Date
): boolean {
  const hour = getVnHour(instant)
  const from = schedule.hourFrom ?? 0
  const to = schedule.hourTo === undefined ? 24 : (schedule.hourTo ?? 24)
  return hour >= from && hour < to
}

export function ruleScheduleCovers(rule: SegmentPricingRule, instant: Date): boolean {
  const instantMs = instant.getTime()
  return inEffectiveRange(rule, instantMs)
    && dayMatches(rule, instant)
    && hourMatches(rule, instant)
}

export function promotionCovers(promotion: SegmentPromotion, instant: Date): boolean {
  const instantMs = instant.getTime()
  return inEffectiveRange(promotion, instantMs)
    && dayMatches(promotion, instant)
    && hourMatches(promotion, instant)
}

function normalizeRule(rule: SegmentPricingRule): SegmentPricingRule {
  return {
    ...rule,
    hourFrom: rule.hourFrom ?? 0,
    hourTo: rule.hourTo === undefined ? null : rule.hourTo,
    daysOfWeek: rule.daysOfWeek ?? [],
    dayType: rule.dayType ?? null,
    effectiveFrom: rule.effectiveFrom ?? null,
    effectiveTo: rule.effectiveTo ?? null,
    createdAt: rule.createdAt ?? null,
  }
}

function normalizePromotion(
  promotion: SegmentPromotion | PromotionSnapshot | null | undefined
): SegmentPromotion | null {
  if (!promotion) return null
  const value = Number(promotion.discountValue)
  if (!Number.isFinite(value) || value <= 0) return null
  return {
    ruleId: promotion.ruleId,
    name: promotion.name,
    discountType: promotion.discountType as PromotionDiscountType,
    discountValue: value,
    hourFrom: 'hourFrom' in promotion ? promotion.hourFrom : 0,
    hourTo: 'hourTo' in promotion
      ? promotion.hourTo
      : null,
    daysOfWeek: 'daysOfWeek' in promotion ? promotion.daysOfWeek ?? [] : [],
    dayType: 'dayType' in promotion ? promotion.dayType ?? null : null,
    effectiveFrom: 'effectiveFrom' in promotion ? promotion.effectiveFrom ?? null : null,
    effectiveTo: 'effectiveTo' in promotion ? promotion.effectiveTo ?? null : null,
  }
}

function windowWidth(rule: SegmentPricingRule): number {
  const from = rule.hourFrom ?? 0
  const to = rule.hourTo === undefined ? 24 : (rule.hourTo ?? 24)
  return to - from
}

function buildBoundaries(
  startMs: number,
  endMs: number,
  schedules: Array<SegmentPricingRule | SegmentPromotion>
): number[] {
  const boundaries = new Set<number>([startMs, endMs])

  for (const schedule of schedules) {
    const from = toMs(schedule.effectiveFrom)
    if (from != null && from > startMs && from < endMs) boundaries.add(from)
    const to = toMs(schedule.effectiveTo)
    if (to != null && to + 1 > startMs && to + 1 < endMs) boundaries.add(to + 1)
  }

  const firstHourBoundary = Math.floor(startMs / HOUR_MS) * HOUR_MS + HOUR_MS
  for (let t = firstHourBoundary; t < endMs; t += HOUR_MS) {
    boundaries.add(t)
  }

  return [...boundaries].sort((a, b) => a - b)
}

function chooseRule(
  instant: Date,
  selectedRule: SegmentPricingRule | null,
  sortedCandidates: SegmentPricingRule[]
): SegmentPricingRule | null {
  if (selectedRule && ruleScheduleCovers(selectedRule, instant)) return selectedRule
  for (const candidate of sortedCandidates) {
    if (ruleScheduleCovers(candidate, instant)) return candidate
  }
  return null
}

export function splitPlaySegments(input: {
  startTime: Date
  activeMs: number
  selectedRule?: SegmentPricingRule | null
  candidateRules?: SegmentPricingRule[]
  promotion?: SegmentPromotion | PromotionSnapshot | null
}): Result<RawSegment[]> {
  const { startTime, activeMs } = input
  if (activeMs <= 0) return ok([])

  const startMs = startTime.getTime()
  const endMs = startMs + activeMs
  const selectedRule = input.selectedRule ? normalizeRule(input.selectedRule) : null
  const unique = new Map<string, SegmentPricingRule>()
  if (selectedRule) unique.set(selectedRule.ruleId, selectedRule)
  for (const rule of input.candidateRules ?? []) {
    const normalized = normalizeRule(rule)
    if (!unique.has(normalized.ruleId)) unique.set(normalized.ruleId, normalized)
  }

  const sortedCandidates = [...unique.values()].sort((a, b) => {
    const widthDiff = windowWidth(a) - windowWidth(b)
    if (widthDiff !== 0) return widthDiff
    const aEffective = toMs(a.effectiveFrom) ?? Number.NEGATIVE_INFINITY
    const bEffective = toMs(b.effectiveFrom) ?? Number.NEGATIVE_INFINITY
    if (aEffective !== bEffective) return bEffective - aEffective
    const aCreated = toMs(a.createdAt) ?? Number.NEGATIVE_INFINITY
    const bCreated = toMs(b.createdAt) ?? Number.NEGATIVE_INFINITY
    if (aCreated !== bCreated) return bCreated - aCreated
    return a.ruleId.localeCompare(b.ruleId)
  })

  const promotion = normalizePromotion(input.promotion)
  const boundaries = buildBoundaries(startMs, endMs, [
    ...unique.values(),
    ...(promotion ? [promotion] : []),
  ])

  const rawSegments: Array<{
    rule: SegmentPricingRule
    startMs: number
    endMs: number
    promotionEligible: boolean
  }> = []

  for (let index = 0; index < boundaries.length - 1; index += 1) {
    const t0 = boundaries[index]
    const t1 = boundaries[index + 1]
    if (t1 <= t0) continue
    const instant = new Date(t0)
    const rule = chooseRule(instant, selectedRule, sortedCandidates)
    if (!rule) {
      return err('NO_APPLICABLE_PRICING_RULE', instant.toISOString())
    }
    const eligible = promotion ? promotionCovers(promotion, instant) : false
    const previous = rawSegments[rawSegments.length - 1]
    if (
      previous
      && previous.rule.ruleId === rule.ruleId
      && previous.promotionEligible === eligible
      && previous.endMs === t0
    ) {
      previous.endMs = t1
    } else {
      rawSegments.push({
        rule,
        startMs: t0,
        endMs: t1,
        promotionEligible: eligible,
      })
    }
  }

  return ok(rawSegments.map((segment) => ({
    rule: segment.rule,
    start: new Date(segment.startMs),
    end: new Date(segment.endMs),
    hours: round2((segment.endMs - segment.startMs) / HOUR_MS),
    promotionEligible: segment.promotionEligible,
  })))
}

export function ruleCoversAnyInRange(
  rule: SegmentPricingRule,
  start: Date,
  end: Date
): boolean {
  const startMs = start.getTime()
  const endMs = end.getTime()
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return false
  if (endMs === startMs) return ruleScheduleCovers(rule, start)
  const boundaries = buildBoundaries(startMs, endMs, [rule])
  for (let index = 0; index < boundaries.length - 1; index += 1) {
    const t0 = boundaries[index]
    const t1 = boundaries[index + 1]
    if (t1 <= t0) continue
    if (ruleScheduleCovers(rule, new Date(t0))) return true
  }
  return false
}

export function promotionCoversAnyInRange(
  promotion: SegmentPromotion,
  start: Date,
  end: Date
): boolean {
  const normalized = normalizePromotion(promotion)
  if (!normalized) return false
  const startMs = start.getTime()
  const endMs = end.getTime()
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return false
  if (endMs === startMs) return promotionCovers(normalized, start)
  const boundaries = buildBoundaries(startMs, endMs, [normalized])
  for (let index = 0; index < boundaries.length - 1; index += 1) {
    const t0 = boundaries[index]
    const t1 = boundaries[index + 1]
    if (t1 <= t0) continue
    if (promotionCovers(normalized, new Date(t0))) return true
  }
  return false
}

export function calculateSegmentedPlayerPrice(input: {
  startTime: Date
  endTime: Date
  pausedSeconds: number
  selectedRule?: SegmentPricingRule | null
  candidateRules?: SegmentPricingRule[]
  promotion?: SegmentPromotion | PromotionSnapshot | null
}): Result<SegmentedPlayerPriceResult> {
  const { startTime, endTime } = input
  const safePausedSeconds = Number.isFinite(input.pausedSeconds)
    ? Math.max(0, input.pausedSeconds)
    : 0
  const totalHours = calcHours(startTime, endTime, safePausedSeconds)
  const activeMs = Math.max(
    0,
    endTime.getTime() - startTime.getTime() - safePausedSeconds * 1000
  )

  if (activeMs <= 0) {
    return ok({
      totalHours,
      subtotal: 0,
      promotionDiscount: 0,
      grandTotal: 0,
      pausedSeconds: safePausedSeconds,
      pricingRuleName: input.selectedRule?.ruleName ?? '',
      segments: [],
    })
  }

  const promotion = normalizePromotion(input.promotion)
  const splitResult = splitPlaySegments({
    startTime,
    activeMs,
    selectedRule: input.selectedRule ?? null,
    candidateRules: input.candidateRules ?? [],
    promotion,
  })
  if (!splitResult.ok) return splitResult

  const rows = splitResult.value.map((segment) => ({
    segment,
    subtotal: calculateTieredSubtotal(
      segment.rule.hourlyRate,
      segment.rule.tiers,
      segment.hours
    ),
    discountAmount: 0,
  }))

  const subtotal = rows.reduce((sum, row) => sum + row.subtotal, 0)
  let promotionDiscount = 0

  if (promotion) {
    const eligible = rows.filter((row) => row.segment.promotionEligible)
    const value = Number(promotion.discountValue)
    if (eligible.length > 0 && Number.isFinite(value) && value > 0) {
      const type = promotion.discountType
      if (type === 'PERCENT' || type === 'PERCENT_PLAY_TIME') {
        for (const row of eligible) {
          const discount = Math.min(
            row.subtotal,
            Math.max(0, Math.round(row.subtotal * value / 100))
          )
          row.discountAmount = discount
          promotionDiscount += discount
        }
      } else if (type === 'FIXED_PER_HOUR') {
        for (const row of eligible) {
          const discount = Math.min(
            row.subtotal,
            Math.max(0, Math.round(row.segment.hours * value))
          )
          row.discountAmount = discount
          promotionDiscount += discount
        }
      } else if (type === 'FIXED_AMOUNT') {
        const eligibleSubtotal = eligible.reduce((sum, row) => sum + row.subtotal, 0)
        let remaining = Math.min(Math.round(value), eligibleSubtotal)
        for (const row of eligible) {
          if (remaining <= 0) break
          const discount = Math.min(row.subtotal, remaining)
          row.discountAmount = discount
          remaining -= discount
          promotionDiscount += discount
        }
      }
    }
  }

  promotionDiscount = Math.min(subtotal, Math.max(0, promotionDiscount))
  const grandTotal = Math.max(0, subtotal - promotionDiscount)
  const mergedRows: Array<{
    rule: SegmentPricingRule
    start: Date
    end: Date
    hours: number
    subtotal: number
    discountAmount: number
  }> = []
  for (const row of rows) {
    const previous = mergedRows[mergedRows.length - 1]
    if (previous && previous.rule.ruleId === row.segment.rule.ruleId) {
      previous.end = row.segment.end
      previous.hours = round2(previous.hours + row.segment.hours)
      previous.subtotal += row.subtotal
      previous.discountAmount += row.discountAmount
    } else {
      mergedRows.push({
        rule: row.segment.rule,
        start: row.segment.start,
        end: row.segment.end,
        hours: row.segment.hours,
        subtotal: row.subtotal,
        discountAmount: row.discountAmount,
      })
    }
  }
  const ruleNames = Array.from(
    new Set(mergedRows.map((row) => row.rule.ruleName).filter(Boolean))
  )

  return ok({
    totalHours,
    subtotal,
    promotionDiscount,
    grandTotal,
    pausedSeconds: safePausedSeconds,
    pricingRuleName: ruleNames.join(' + ') || (input.selectedRule?.ruleName ?? ''),
    segments: mergedRows.map((row) => {
      const total = Math.max(0, row.subtotal - row.discountAmount)
      return {
        ruleId: row.rule.ruleId,
        ruleName: row.rule.ruleName,
        startTime: row.start.toISOString(),
        endTime: row.end.toISOString(),
        hours: row.hours,
        subtotal: row.subtotal,
        discountAmount: row.discountAmount,
        total,
      }
    }),
  })
}
