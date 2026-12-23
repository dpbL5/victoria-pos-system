import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { MoreScreen } from './more-screen'

// Bộ quyền đại diện 4 nhóm người dùng (role hệ thống cũ → permission set)
const ROLE_PRESETS = vi.hoisted(() => ({
  ADMIN: { id: 'r1', key: 'ADMIN', name: 'Quản trị viên', locked: true, permissions: [] },
  MANAGER: {
    id: 'r2', key: null, name: 'Quản lý', locked: false,
    permissions: [
      'shifts.view', 'bookings.view', 'customers.view', 'memberships.register', 'memberships.renew',
      'memberships.plans.manage', 'products.view', 'stock.view',
      'lessons.view', 'classes.view', 'students.view', 'reports.view', 'reports.viewAll',
    ],
  },
  STAFF: {
    id: 'r3', key: null, name: 'Nhân viên', locked: false,
    permissions: ['sessions.view', 'sessions.checkin', 'bookings.view', 'customers.view', 'memberships.register'],
  },
  TEACHER: {
    id: 'r4', key: null, name: 'Giáo viên', locked: false,
    permissions: ['students.view', 'classes.view', 'lessons.view'],
  },
}))
const session = vi.hoisted(() => ({ roleKey: 'ADMIN' }))
const fetchedUrls = vi.hoisted(() => [] as (string | null)[])
const settingValues = vi.hoisted(() => ({} as Record<string, string>))

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: () => {} }) }))
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ success: () => {}, error: () => {} }) }))
vi.mock('@/hooks/use-theme', () => ({ useTheme: () => ({ theme: 'light', setTheme: () => {} }) }))
vi.mock('@/hooks/use-api', () => ({
  useApi: (url: string | null) => {
    fetchedUrls.push(url)
    if (!url) return {}
    if (url.startsWith('/api/auth/me')) {
      return { data: { success: true, data: { fullName: 'Tài khoản', username: 'user', role: ROLE_PRESETS[session.roleKey as keyof typeof ROLE_PRESETS] } } }
    }
    if (url.startsWith('/api/shifts')) {
      return { data: { success: true, data: null } }
    }
    if (url.startsWith('/api/settings')) {
      const key = new URL(url, 'http://localhost').searchParams.get('key') ?? ''
      return {
        data: {
          success: true,
          data: { key, value: settingValues[key] ?? '0', label: null },
        },
        mutate: () => Promise.resolve(),
      }
    }
    return {}
  },
}))

function renderFor(role: keyof typeof ROLE_PRESETS) {
  session.roleKey = role
  fetchedUrls.length = 0
  return renderToStaticMarkup(<MoreScreen />)
}

it('ADMIN thấy lối tắt Đào tạo: Lịch học, Lớp học, Học viên', () => {
  const html = renderFor('ADMIN')

  for (const href of ['/lessons', '/classes', '/students']) {
    expect(html).toContain(`href="${href}"`)
  }
})

it('ADMIN thấy mục Google Calendar trong tab Thêm', () => {
  const html = renderFor('ADMIN')

  expect(html).toContain('Google Calendar')
})

it('mọi ô lối tắt dùng chung một màu vàng brand', () => {
  const html = renderFor('ADMIN')

  const tiles = html.match(/flex h-11 w-11 items-center justify-center[^"]*/g) ?? []
  expect(tiles.length).toBeGreaterThan(0)
  const yellow = tiles.filter((tile) => tile.includes('bg-yellow-bg text-yellow-dark'))
  expect(yellow).toHaveLength(tiles.length)
})

it('STAFF không thấy mục Google Calendar', () => {
  const html = renderFor('STAFF')

  expect(html).not.toContain('Google Calendar')
})

// ── Giáo viên ─────────────────────────────────────────────

it('TEACHER thấy tab Thêm với lối tắt chỉ thuộc Đào tạo', () => {
  const html = renderFor('TEACHER')

  for (const href of ['/lessons', '/classes', '/students']) {
    expect(html).toContain(`href="${href}"`)
  }
  for (const href of ['/bookings', '/customers', '/shifts', '/pricing']) {
    expect(html, href).not.toContain(`href="${href}"`)
  }
  expect(html).not.toContain('Google Calendar')
})

it('TEACHER không thấy trạng thái ca quầy và không gọi API bị proxy chặn', () => {
  const html = renderFor('TEACHER')

  expect(html).not.toContain('Chưa mở ca')
  expect(html).not.toContain('Ca đang mở')
  expect(fetchedUrls.some((url) => url?.startsWith('/api/shifts'))).toBe(false)
  expect(fetchedUrls.some((url) => url?.startsWith('/api/settings'))).toBe(false)
})

it('TEACHER vẫn đổi giao diện và đăng xuất được', () => {
  const html = renderFor('TEACHER')

  expect(html).toContain('Đăng xuất')
  expect(html).toContain('Giao diện')
})

// ── Thứ tự lối tắt theo mức dùng (activity_logs 07–10/2026) ─────

const shortcutOrder = (html: string, hrefs: string[]) => {
  const positions = hrefs.map((href) => html.indexOf(`href="${href}"`))
  return positions.every((position, index) => position >= 0 && (index === 0 || position > positions[index - 1]))
}

it('ADMIN: lối tắt xếp từ dùng nhiều tới ít, đủ mọi màn của sidebar', () => {
  const html = renderFor('ADMIN')

  expect(shortcutOrder(html, [
    '/shifts', '/bookings', '/staff', '/customers', '/lessons', '/pricing', '/classes',
    '/students', '/promotions', '/cashflow', '/inventory', '/tools', '/membership-plans', '/reports',
  ])).toBe(true)
})

it('MANAGER có lối tắt Kho (Kho quầy), STAFF thì không', () => {
  expect(renderFor('MANAGER')).toContain('href="/inventory"')
  expect(renderFor('STAFF')).not.toContain('href="/inventory"')
})

it('ADMIN thấy thẻ Cấu hình hệ thống và mặc định thu gọn', () => {
  const html = renderFor('ADMIN')

  expect(html).toContain('Cấu hình hệ thống')
  expect(html).toContain('aria-controls="system-settings"')
  expect(html).toContain('aria-expanded="false"')
  expect(html).toContain('title="Mở rộng cấu hình hệ thống"')
})

it('không phải admin không thấy Cấu hình hệ thống', () => {
  expect(renderFor('TEACHER')).not.toContain('Cấu hình hệ thống')
})

it('ADMIN thấy giá trị cấu hình hiện tại; chưa cấu hình ghi Chưa cài đặt', () => {
  settingValues.PARKING_FEE_UNIT_PRICE = '10000'
  settingValues.LOCKER_FEE_PER_MONTH = '50000'
  settingValues.LOCKER_TOTAL_COUNT = ''
  settingValues.MEMBERSHIP_HOLD_FEE_PER_MONTH = '100000'
  try {
    const html = renderFor('ADMIN')

    expect(html).toContain('10.000đ/xe')
    expect(html).toContain('50.000đ/tháng')
    expect(html).toContain('100.000đ/tháng')
    expect(html).toContain('Chưa cài đặt')
  } finally {
    delete settingValues.PARKING_FEE_UNIT_PRICE
    delete settingValues.LOCKER_FEE_PER_MONTH
    delete settingValues.LOCKER_TOTAL_COUNT
    delete settingValues.MEMBERSHIP_HOLD_FEE_PER_MONTH
  }
})
