import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/shared/auth'
import { repositories } from '@/lib/infrastructure/repositories'

export async function GET(request: NextRequest) {
  try {
    await requireAuth()

    const { searchParams } = new URL(request.url)
    const fromParam = searchParams.get('from')
    const toParam = searchParams.get('to')
    const from = fromParam ? new Date(fromParam) : null
    const to = toParam ? new Date(toParam) : null
    const hasRange = !!from && !!to && Number.isFinite(from.getTime()) && Number.isFinite(to.getTime()) && from <= to

    const rules = hasRange
      ? (await repositories.pricing.findManyWithTiers())
          .filter((rule) =>
            rule.effectiveFrom <= to! && (!rule.effectiveTo || rule.effectiveTo >= from!)
          )
          .sort((a, b) =>
            b.effectiveFrom.getTime() - a.effectiveFrom.getTime()
            || b.createdAt.getTime() - a.createdAt.getTime()
          )
      : await repositories.pricing.getApplicableRules(new Date())

    const data = rules.map((rule) => ({
      id: rule.id,
      name: rule.name,
      ratePerHour: Number(rule.ratePerHour),
      dayType: rule.dayType,
      hourFrom: rule.hourFrom,
      hourTo: rule.hourTo,
      daysOfWeek: rule.daysOfWeek,
      effectiveFrom: rule.effectiveFrom.toISOString(),
      effectiveTo: rule.effectiveTo ? rule.effectiveTo.toISOString() : null,
      createdAt: rule.createdAt.toISOString(),
      tiers: rule.tiers.map((t) => ({
        minHours: t.minHours,
        ratePerHour: Number(t.ratePerHour),
      })),
    }))

    return NextResponse.json({ success: true, data })
  } catch (error) {
    if ((error as Error).message === 'UNAUTHORIZED') {
      return NextResponse.json({ success: false, error: 'Chưa đăng nhập' }, { status: 401 })
    }
    console.error('GET /api/pricing/applicable error:', error)
    return NextResponse.json({ success: false, error: 'Lỗi máy chủ' }, { status: 500 })
  }
}
