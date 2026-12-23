'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronRight, Lock, Phone, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { Input } from '@/components/ui/input'
import { NoticeCard } from '@/components/ui/notice-card'
import { AppSkeleton } from '@/components/ui/skeleton'
import { PAGE_TITLE_CLASS } from '@/components/ui/page-title'
import { usePageRefresh } from '@/components/layout/page-refresh-context'
import { useApi } from '@/hooks/use-api'
import { formatDay } from '@/features/pos/format'

interface LockerHolder {
  customerId: string
  fullName: string
  phone: string | null
  membershipId: string
  startsAt: string
  expiresAt: string
  hold: {
    startedAt: string
    resumeAt: string
    cancelledAt: string | null
  } | null
}

interface LockerOverview {
  total: number
  inUse: number
  available: number
  holders: LockerHolder[]
}

function isHoldActive(hold: LockerHolder['hold'], now: number): boolean {
  if (!hold || hold.cancelledAt) return false
  return new Date(hold.startedAt).getTime() <= now && new Date(hold.resumeAt).getTime() > now
}

export function LockerScreen() {
  const [search, setSearch] = useState('')
  const { data, isLoading, mutate } = useApi<LockerOverview>('/api/lockers', {
    dedupingInterval: 30_000,
  })
  const { registerRefresh } = usePageRefresh()

  useEffect(() => {
    return registerRefresh(() => void mutate())
  }, [registerRefresh, mutate])

  const overview = data?.data
  const error = !data?.success ? ((data?.error as string) ?? '') : ''

  const holders = useMemo(() => {
    const rows = overview?.holders ?? []
    const keyword = search.trim().toLowerCase()
    if (!keyword) return rows
    return rows.filter(
      (holder) =>
        holder.fullName.toLowerCase().includes(keyword) ||
        (holder.phone ?? '').includes(keyword)
    )
  }, [overview, search])

  if (isLoading) return <AppSkeleton />

  // eslint-disable-next-line react-hooks/purity
  const now = Date.now()

  return (
    <div className="min-h-full bg-surface-secondary px-4 py-4 md:px-6 md:py-6">
      <div className="mx-auto max-w-content space-y-4">
        <header>
          <h1 className={`flex items-center gap-2 ${PAGE_TITLE_CLASS}`}>
            <Lock size={20} className="text-text-tertiary" />
            Quản lý Locker
          </h1>
          <p className="mt-1 text-sm text-text-tertiary">
            Tủ locker gửi cung cho hội viên — tối đa 1 tủ/hội viên/kỳ hạn, hết kỳ tự trả tủ.
          </p>
        </header>

        {error && (
          <NoticeCard tone="danger" title="Không tải được dữ liệu" description={error} />
        )}

        {overview && overview.total === 0 && (
          <NoticeCard
            tone="warning"
            title="Chưa cấu hình tổng số locker"
            description="Vào Thêm → Cấu hình hệ thống để nhập tổng số tủ và phí locker/tháng."
          />
        )}

        <Card padding="none" className="overflow-hidden">
          <div className="grid grid-cols-3 divide-x divide-border-default">
            <StatCell label="Tổng số tủ" value={overview?.total ?? 0} />
            <StatCell label="Đang sử dụng" value={overview?.inUse ?? 0} />
            <StatCell label="Còn trống" value={overview?.available ?? 0} />
          </div>
        </Card>

        <Card padding="none" className="overflow-hidden">
          <header className="flex flex-col gap-3 border-b border-border-default px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-semibold text-text-primary">
                Hội viên đang gửi locker
              </h2>
              <p className="text-xs text-text-tertiary">{holders.length} hội viên</p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary"
              />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Tìm tên hoặc SĐT"
                className="pl-9"
                aria-label="Tìm hội viên đang gửi locker"
              />
            </div>
          </header>

          {holders.length === 0 ? (
            <EmptyState
              icon={Lock}
              message="Chưa có hội viên gửi locker"
              description="Bật thuê locker khi đăng ký hoặc gia hạn hội viên để gán tủ."
            />
          ) : (
            <ul className="divide-y divide-border-default">
              {holders.map((holder) => {
                const holdActive = isHoldActive(holder.hold, now)
                return (
                  <li key={holder.customerId}>
                    <Link
                      href={`/customers/${holder.customerId}`}
                      className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-secondary"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-medium text-text-primary">
                            {holder.fullName}
                          </span>
                          {holdActive && (
                            <Badge variant="warning" size="sm">Bảo lưu</Badge>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-text-tertiary">
                          {holder.phone && (
                            <span className="inline-flex items-center gap-1">
                              <Phone size={12} />
                              {holder.phone}
                            </span>
                          )}
                          <span>
                            Kỳ hạn: {formatDay(holder.startsAt)} – {formatDay(holder.expiresAt)}
                          </span>
                        </div>
                        {holdActive && holder.hold && (
                          <p className="mt-0.5 text-xs text-text-tertiary">
                            Đang bảo lưu đến {formatDay(holder.hold.resumeAt)}
                          </p>
                        )}
                      </div>
                      <ChevronRight size={16} className="shrink-0 text-text-tertiary" />
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>
      </div>
    </div>
  )
}

function StatCell({ label, value }: { label: string; value: number }) {
  return (
    <div className="px-2 py-3 text-center">
      <p className="text-[10px] uppercase tracking-wide text-text-tertiary">{label}</p>
      <p className="mt-0.5 text-lg font-bold tabular-nums text-text-primary">{value}</p>
    </div>
  )
}
