import { expect, it, vi } from 'vitest'
import { jwtVerify } from 'jose'

const cookieStore = vi.hoisted(() => ({ set: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => cookieStore }))
vi.mock('@/lib/infrastructure/prisma', () => ({ prisma: {} }))
vi.stubEnv('SESSION_SECRET', 'test-session-secret-at-least-32-characters-long')

it('JWT, cookie đăng nhập và CSRF cùng hết hạn sau 7 ngày', async () => {
  const { createSession } = await import('@/lib/shared/auth')
  const token = await createSession({
    userId: 'staff-1', username: 'staff', fullName: 'Nhân viên', roleId: null, roleName: null,
  }, true)
  const { payload } = await jwtVerify(token, new TextEncoder().encode(process.env.SESSION_SECRET))

  expect(payload.exp! - payload.iat!).toBe(604800)
  expect(cookieStore.set).toHaveBeenCalledWith('qltrungcung_session', token, expect.objectContaining({
    maxAge: 604800, httpOnly: true, sameSite: 'lax', path: '/', secure: true,
  }))
  expect(cookieStore.set).toHaveBeenCalledWith('qltrungcung_csrf', expect.any(String), expect.objectContaining({
    maxAge: 604800, httpOnly: false, sameSite: 'lax', path: '/', secure: true,
  }))
  vi.unstubAllEnvs()
})

it('cookie Secure theo scheme thực của request — HTTP LAN vẫn lưu được phiên', async () => {
  const { isSecureRequest } = await import('@/lib/shared/auth')
  expect(isSecureRequest(new Request('http://192.168.1.5:3000/api/auth/login', {
    headers: { 'x-forwarded-proto': 'https' },
  }))).toBe(true)
  expect(isSecureRequest(new Request('http://192.168.1.5:3000/api/auth/login', {
    headers: { 'x-forwarded-proto': 'http' },
  }))).toBe(false)
  expect(isSecureRequest(new Request('http://192.168.1.5:3000/api/auth/login'))).toBe(false)
  expect(isSecureRequest(new Request('https://pos.example.com/api/auth/login'))).toBe(true)
})
