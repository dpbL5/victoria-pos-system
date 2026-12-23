// ── Page guard server-side cho các trang dashboard ─────
// User phải có ít nhất một quyền trong các nhóm khai báo; không đủ quyền thì
// redirect về module đầu tiên user được vào (xem firstAccessibleModuleRoute).
// User không vào được module nào → '/' → layout hiển thị màn hình "Chưa phân vai".
import { redirect } from 'next/navigation'
import { requireAuth, type AuthUser } from '@/lib/shared/auth'
import { firstAccessibleModuleRoute, hasAccess, hasPageAccess } from '@/lib/shared/permissions'

export async function requirePageAccess(...groupKeys: string[]): Promise<AuthUser> {
  const user = await requireAuth()
  const roleKey = user.role?.key
  if (!hasPageAccess(user.role?.permissions, groupKeys, roleKey)) {
    redirect(firstAccessibleModuleRoute(user.role?.permissions, roleKey) ?? '/')
  }
  return user
}

export async function requirePagePermission(permission: string): Promise<AuthUser> {
  const user = await requireAuth()
  const roleKey = user.role?.key
  if (hasAccess(user.role?.permissions, roleKey, permission)) return user
  const groupKey = permission.split('.')[0]
  redirect(firstAccessibleModuleRoute(user.role?.permissions, roleKey, groupKey) ?? '/')
}
