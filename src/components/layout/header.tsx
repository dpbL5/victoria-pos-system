"use client";

import { usePathname } from 'next/navigation'
import { RefreshCw } from 'lucide-react'
import { Logo } from '@/components/ui/logo'
import { PAGE_TITLE_CLASS } from '@/components/ui/page-title'
import { usePageRefresh } from './page-refresh-context'

interface HeaderProps {
  userFullName: string
  /** Tên vai trò hiển thị — null = "Chưa phân vai" */
  roleName: string | null
}

const TITLES: Record<string, string> = {
  '/sessions': 'Ca hôm nay',
  '/bookings': 'Đặt lịch',
  '/shifts': 'Ca làm',
  '/customers': 'Hội viên',
  '/lockers': 'Quản lý Locker',
  '/inventory/movements': 'Lịch sử kho',
  '/inventory': 'Kho quầy',
  '/reports': 'Báo cáo',
  '/pricing': 'Bảng giá',
  '/promotions': 'Khuyến mại giờ chơi',
  '/tools': 'Dụng cụ quầy',
  '/staff': 'Nhân viên',
  '/roles': 'Vai trò',
  '/settings': 'Thêm',
  '/cashflow': 'Thu chi',
  '/membership-plans': 'Gói hội viên',
  '/transactions': 'Giao dịch trong ca',
  '/lessons': 'Đào tạo',
  '/students': 'Đào tạo',
  '/classes': 'Lớp học',
}

function getTitle(pathname: string): string {
  for (const [href, title] of Object.entries(TITLES)) {
    if (pathname.startsWith(href)) return title
  }
  return ''
}

export function Header({ userFullName, roleName }: HeaderProps) {
  const pathname = usePathname()
  const { refresh } = usePageRefresh()
  const roleLabel = roleName ?? 'Chưa phân vai'
  const initial = userFullName.charAt(0).toUpperCase()
  const title = getTitle(pathname)

  return (
    <header className="md:hidden sticky top-0 z-30 flex items-center gap-3 border-b border-zinc-200 dark:border-zinc-800 bg-white/95 dark:bg-zinc-950/95 backdrop-blur-md px-4 py-2.5">
      <div className="flex items-center gap-2">
      <div className="relative h-9 w-9 shrink-0">
          <Logo className="h-full w-full" />
        </div>
        {title && (
          <h1 className={PAGE_TITLE_CLASS}>
            {title}
          </h1>
        )}
      </div>

      <div className="flex-1" />

      {refresh && (
        <button
          type="button"
          onClick={() => refresh()}
          title="Làm mới"
          aria-label="Làm mới"
          className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
        >
          <RefreshCw size={18} />
        </button>
      )}

      <div className="hidden sm:flex items-center gap-2">
      <div className="flex h-7 w-7 items-center justify-center rounded-full bg-info text-[10px] font-bold text-white">
          {initial}
        </div>
        <div className="text-right">
          <p className="text-xs font-medium text-zinc-900 dark:text-white leading-tight">
            {userFullName}
          </p>
          <p className="text-[10px] text-zinc-400 dark:text-zinc-500 leading-tight">
            {roleLabel}
          </p>
        </div>
      </div>
    </header>
  )
}
