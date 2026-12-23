import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/shared/auth'
import { repositories } from '@/lib/infrastructure/repositories'
import type { PromotionRuleRow } from '@/lib/promotions'

function toOption(rule: PromotionRuleRow) {
  return {
    ruleId: rule.id,
    name: rule.name,
    discountType: rule.discountType,
    discountValue: Number(rule.discountValue),
    hourFrom: rule.hourFrom,
    hourTo: rule.hourTo,
    daysOfWeek: rule.daysOfWeek,
    dayType: rule.dayType,
    effectiveFrom: rule.effectiveFrom.toISOString(),
    effectiveTo: rule.effectiveTo ? rule.effectiveTo.toISOString() : null,
    isActive: rule.isActive,
  }
}

export async function GET(request: NextRequest) {
  try {
    await requireAuth()

    const { searchParams } = new URL(request.url)
    const fromParam = searchParams.get('from')
    const toParam = searchParams.get('to')
    const from = fromParam ? new Date(fromParam) : null
    const to = toParam ? new Date(toParam) : null
    const hasRange = !!from && !!to && Number.isFinite(from.getTime()) && Number.isFinite(to.getTime()) && from <= to

    if (hasRange) {
      const rules = (await repositories.promotions.findMany())
        .filter((rule) =>
          rule.isActive
          && rule.effectiveFrom <= to!
          && (!rule.effectiveTo || rule.effectiveTo >= from!)
        )
        .sort((a, b) =>
          b.effectiveFrom.getTime() - a.effectiveFrom.getTime()
          || b.createdAt.getTime() - a.createdAt.getTime()
        )
      return NextResponse.json({ success: true, data: rules.map(toOption) })
    }

    const promotions = await repositories.promotions.findAvailable(new Date())
    return NextResponse.json({ success: true, data: promotions.map(toOption) })
  } catch (error) {
    if ((error as Error).message === 'UNAUTHORIZED') {
      return NextResponse.json({ success: false, error: 'Chưa đăng nhập' }, { status: 401 })
    }

    console.error('GET /api/promotions/available error:', error)
    return NextResponse.json({ success: false, error: 'Lỗi máy chủ' }, { status: 500 })
  }
}
