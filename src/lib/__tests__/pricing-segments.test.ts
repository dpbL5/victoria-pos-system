import { describe, expect, it } from 'vitest'
import {
  calculateSegmentedPlayerPrice,
  ruleCoversAnyInRange,
  type SegmentPricingRule,
  type SegmentPromotion,
} from '@/lib/sessions/pricing-segments'

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6]

function rule(over: Partial<SegmentPricingRule> & { ruleId: string; ruleName: string; hourlyRate: number }): SegmentPricingRule {
  return {
    tiers: [],
    hourFrom: 0,
    hourTo: null,
    daysOfWeek: ALL_DAYS,
    ...over,
  }
}

const HSSV = rule({
  ruleId: 'hssv',
  ruleName: 'HSSV',
  hourlyRate: 40_000,
  hourFrom: 15,
  hourTo: 17,
})
const NORMAL = rule({
  ruleId: 'normal',
  ruleName: 'Giờ thường',
  hourlyRate: 60_000,
})

const at = (iso: string) => new Date(iso)

describe('calculateSegmentedPlayerPrice — chia đoạn theo khung giờ', () => {
  it('2h chơi 15:30–17:30 = 30p HSSV + 1h30 giờ thường', () => {
    const result = calculateSegmentedPlayerPrice({
      startTime: at('2026-10-19T15:30:00+07:00'),
      endTime: at('2026-10-19T17:30:00+07:00'),
      pausedSeconds: 0,
      selectedRule: HSSV,
      candidateRules: [HSSV, NORMAL],
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.subtotal).toBe(90_000)
    expect(result.value.totalHours).toBe(2)
    expect(result.value.segments.map((segment) => [segment.ruleId, segment.hours, segment.subtotal])).toEqual([
      ['hssv', 1.5, 60_000],
      ['normal', 0.5, 30_000],
    ])
  })

  it('tiers tính riêng trên từng đoạn rồi cộng lại', () => {
    const ruleA = rule({
      ruleId: 'a',
      ruleName: 'A',
      hourlyRate: 100_000,
      tiers: [{ minHours: 1, ratePerHour: 50_000 }],
      hourFrom: 15,
      hourTo: 17,
    })
    const ruleB = rule({
      ruleId: 'b',
      ruleName: 'B',
      hourlyRate: 80_000,
      tiers: [{ minHours: 1, ratePerHour: 40_000 }],
      hourFrom: 17,
      hourTo: 19,
    })
    const result = calculateSegmentedPlayerPrice({
      startTime: at('2026-10-19T15:00:00+07:00'),
      endTime: at('2026-10-19T18:00:00+07:00'),
      pausedSeconds: 0,
      selectedRule: ruleA,
      candidateRules: [ruleA, ruleB],
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    // Rule A: 1h × 100k + 1h × 50k = 150k; Rule B: 1h × 80k = 80k
    expect(result.value.subtotal).toBe(230_000)
    expect(result.value.segments.map((segment) => segment.ruleId)).toEqual(['a', 'b'])
  })

  it('pause dồn về cuối: 2h trừ 30p pause còn 1.5h chơi tính từ lúc bắt đầu', () => {
    const result = calculateSegmentedPlayerPrice({
      startTime: at('2026-10-19T15:30:00+07:00'),
      endTime: at('2026-10-19T17:30:00+07:00'),
      pausedSeconds: 1800,
      selectedRule: HSSV,
      candidateRules: [HSSV, NORMAL],
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.totalHours).toBe(1.5)
    expect(result.value.segments).toHaveLength(1)
    expect(result.value.segments[0]).toMatchObject({ ruleId: 'hssv', hours: 1.5 })
    expect(result.value.subtotal).toBe(60_000)
  })

  it('rule khung hẹp hơn thắng khi chồng lấn (không có selected rule)', () => {
    const broad = rule({ ruleId: 'broad', ruleName: 'Rộng', hourlyRate: 100_000 })
    const narrow = rule({
      ruleId: 'narrow',
      ruleName: 'Hẹp',
      hourlyRate: 40_000,
      hourFrom: 15,
      hourTo: 17,
    })
    const result = calculateSegmentedPlayerPrice({
      startTime: at('2026-10-19T15:30:00+07:00'),
      endTime: at('2026-10-19T17:30:00+07:00'),
      pausedSeconds: 0,
      candidateRules: [broad, narrow],
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.segments.map((segment) => segment.ruleId)).toEqual(['narrow', 'broad'])
  })

  it('không có rule phủ một phần thời gian → NO_APPLICABLE_PRICING_RULE', () => {
    const result = calculateSegmentedPlayerPrice({
      startTime: at('2026-10-19T17:00:00+07:00'),
      endTime: at('2026-10-19T18:00:00+07:00'),
      pausedSeconds: 0,
      selectedRule: HSSV,
      candidateRules: [HSSV],
    })

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('NO_APPLICABLE_PRICING_RULE')
  })

  it('khuyến mại % chỉ giảm trên đoạn nằm trong khung giờ của khuyến mại', () => {
    const promotion: SegmentPromotion = {
      ruleId: 'promo-50',
      name: 'Giảm 50%',
      discountType: 'PERCENT',
      discountValue: 50,
      hourFrom: 15,
      hourTo: 16,
      daysOfWeek: ALL_DAYS,
    }
    const result = calculateSegmentedPlayerPrice({
      startTime: at('2026-10-19T15:30:00+07:00'),
      endTime: at('2026-10-19T17:30:00+07:00'),
      pausedSeconds: 0,
      selectedRule: HSSV,
      candidateRules: [HSSV, NORMAL],
      promotion,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    // 15:30–16:00: 20k subtotal → giảm 10k; 16:00–17:00 40k; 17:00–17:30 30k
    expect(result.value.subtotal).toBe(90_000)
    expect(result.value.promotionDiscount).toBe(10_000)
    expect(result.value.grandTotal).toBe(80_000)
    expect(result.value.segments.map((segment) => segment.discountAmount)).toEqual([10_000, 0])
  })

  it('FIXED_AMOUNT chỉ áp một lần và clamp theo phần đủ điều kiện', () => {
    const promotion: SegmentPromotion = {
      ruleId: 'promo-fixed',
      name: 'Giảm 100k',
      discountType: 'FIXED_AMOUNT',
      discountValue: 100_000,
      hourFrom: 15,
      hourTo: 16,
      daysOfWeek: ALL_DAYS,
    }
    const result = calculateSegmentedPlayerPrice({
      startTime: at('2026-10-19T15:30:00+07:00'),
      endTime: at('2026-10-19T17:30:00+07:00'),
      pausedSeconds: 0,
      selectedRule: HSSV,
      candidateRules: [HSSV, NORMAL],
      promotion,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    // Phần 15:30–16:00 chỉ 20k nên giảm tối đa 20k
    expect(result.value.promotionDiscount).toBe(20_000)
    expect(result.value.grandTotal).toBe(70_000)
  })

  it('qua nửa đêm đổi ngày vẫn chia theo khung giờ của ngày mới', () => {
    const nightRule = rule({
      ruleId: 'night',
      ruleName: 'Đêm',
      hourlyRate: 80_000,
      hourFrom: 0,
      hourTo: 6,
    })
    const dayRule = rule({
      ruleId: 'day',
      ruleName: 'Ngày',
      hourlyRate: 100_000,
      hourFrom: 22,
      hourTo: null,
    })
    const result = calculateSegmentedPlayerPrice({
      startTime: at('2026-10-19T23:30:00+07:00'),
      endTime: at('2026-10-20T01:30:00+07:00'),
      pausedSeconds: 0,
      selectedRule: dayRule,
      candidateRules: [dayRule, nightRule],
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.segments.map((segment) => [segment.ruleId, segment.hours])).toEqual([
      ['day', 0.5],
      ['night', 1.5],
    ])
  })

  it('ruleCoversAnyInRange nhận biết rule có phủ ít nhất một phần khoảng', () => {
    expect(ruleCoversAnyInRange(HSSV, at('2026-10-19T17:00:00+07:00'), at('2026-10-19T18:00:00+07:00'))).toBe(false)
    expect(ruleCoversAnyInRange(HSSV, at('2026-10-19T16:30:00+07:00'), at('2026-10-19T18:00:00+07:00'))).toBe(true)
  })
})
