import { describe, it, expect, vi, beforeEach } from 'vitest'

// Regression: chặn leo thang đặc quyền qua users.* — chỉ ADMIN hệ thống được
// gán/sửa/đặt lại mật khẩu tài khoản ADMIN và không được làm mất ADMIN cuối cùng.
const fakeStore = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
  role: { findUnique: vi.fn() },
  activityLog: { create: vi.fn() },
  shiftParticipant: { findMany: vi.fn() },
}))

vi.mock('@/lib/infrastructure/prisma', () => ({
  prisma: { $transaction: (work: (store: unknown) => Promise<unknown>) => work(fakeStore) },
}))

import { createUser, updateUser, resetUserPassword } from '@/lib/users'
import { createRepositories } from '@/lib/infrastructure/repositories'

const repos = createRepositories(fakeStore as never)

const ADMIN_ROLE = { id: 'role-admin', key: 'ADMIN', name: 'Quản trị viên', locked: true, permissions: [], _count: { users: 1 } }
const CUSTOM_ROLE = { id: 'role-staff', key: null, name: 'Nhân viên', locked: false, permissions: [], _count: { users: 1 } }

interface FakeUser {
  id: string
  username: string
  fullName: string
  isActive: boolean
  roleId: string | null
  role: typeof ADMIN_ROLE | typeof CUSTOM_ROLE | null
}

function makeUser(id: string, role: FakeUser['role'], isActive = true): FakeUser {
  return { id, username: id, fullName: id, roleId: role?.id ?? null, role, isActive }
}

let users: Record<string, FakeUser>
let roles: Record<string, typeof ADMIN_ROLE | typeof CUSTOM_ROLE>

beforeEach(() => {
  vi.clearAllMocks()
  users = {
    admin1: makeUser('admin1', ADMIN_ROLE),
    admin2: makeUser('admin2', ADMIN_ROLE),
    staff: makeUser('staff', CUSTOM_ROLE),
  }
  roles = { [ADMIN_ROLE.id]: ADMIN_ROLE, [CUSTOM_ROLE.id]: CUSTOM_ROLE }

  fakeStore.user.findUnique.mockImplementation(async ({ where }: { where: { id?: string; username?: string } }) => {
    if (where.id) return users[where.id] ?? null
    if (where.username) return Object.values(users).find((u) => u.username === where.username) ?? null
    return null
  })
  fakeStore.role.findUnique.mockImplementation(async ({ where }: { where: { id?: string; key?: string } }) => {
    if (where.id) return roles[where.id] ?? null
    return Object.values(roles).find((r) => r.key === where.key) ?? null
  })
  fakeStore.user.create.mockImplementation(async ({ data }: { data: { username: string; fullName: string; roleId: string | null } }) => ({
    id: 'new-user',
    username: data.username,
    fullName: data.fullName,
    roleId: data.roleId,
    role: data.roleId ? roles[data.roleId] : null,
    isActive: true,
    createdAt: new Date(),
  }))
  fakeStore.user.update.mockImplementation(async ({ where, data }: { where: { id: string }; data: Partial<FakeUser> }) => ({
    ...users[where.id],
    ...data,
    role: data.roleId === undefined ? users[where.id].role : (data.roleId ? roles[data.roleId] : null),
    createdAt: new Date(),
  }))
  fakeStore.user.count.mockResolvedValue(0)
  fakeStore.shiftParticipant.findMany.mockResolvedValue([])
  fakeStore.activityLog.create.mockResolvedValue({})
})

describe('chặn leo thang đặc quyền ở use-case users', () => {
  it('createUser: non-ADMIN không được tạo tài khoản có vai trò ADMIN', async () => {
    const result = await createUser(
      { staffId: 'staff', username: 'new', password: 'secret123', fullName: 'New', roleId: ADMIN_ROLE.id },
      repos,
    )
    expect(result).toEqual({ ok: false, error: { code: 'FORBIDDEN' } })
    expect(fakeStore.user.create).not.toHaveBeenCalled()
  })

  it('createUser: ADMIN hệ thống được tạo tài khoản có vai trò ADMIN', async () => {
    const result = await createUser(
      { staffId: 'admin1', username: 'new', password: 'secret123', fullName: 'New', roleId: ADMIN_ROLE.id },
      repos,
    )
    expect(result.ok).toBe(true)
  })

  it('updateUser: non-ADMIN không được sửa tài khoản ADMIN', async () => {
    const result = await updateUser({ staffId: 'staff', userId: 'admin2', fullName: 'Đổi tên' }, repos)
    expect(result).toEqual({ ok: false, error: { code: 'FORBIDDEN' } })
    expect(fakeStore.user.update).not.toHaveBeenCalled()
  })

  it('updateUser: non-ADMIN không được gán vai trò ADMIN cho người khác', async () => {
    const result = await updateUser({ staffId: 'staff', userId: 'staff', roleId: ADMIN_ROLE.id }, repos)
    expect(result).toEqual({ ok: false, error: { code: 'FORBIDDEN' } })
    expect(fakeStore.user.update).not.toHaveBeenCalled()
  })

  it('updateUser: không được hạ vai trò ADMIN cuối cùng', async () => {
    fakeStore.user.count.mockResolvedValue(0)
    const result = await updateUser({ staffId: 'admin1', userId: 'admin2', roleId: CUSTOM_ROLE.id }, repos)
    expect(result).toEqual({ ok: false, error: { code: 'LAST_ADMIN' } })
    expect(fakeStore.user.count).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ isActive: true, id: { not: 'admin2' }, role: { key: 'ADMIN' } }),
    }))
    expect(fakeStore.user.update).not.toHaveBeenCalled()
  })

  it('updateUser: không được vô hiệu hoá ADMIN cuối cùng', async () => {
    fakeStore.user.count.mockResolvedValue(0)
    const result = await updateUser({ staffId: 'admin1', userId: 'admin2', isActive: false }, repos)
    expect(result).toEqual({ ok: false, error: { code: 'LAST_ADMIN' } })
    expect(fakeStore.user.update).not.toHaveBeenCalled()
  })

  it('updateUser: còn ADMIN khác thì được hạ vai trò một ADMIN', async () => {
    fakeStore.user.count.mockResolvedValue(1)
    const result = await updateUser({ staffId: 'admin1', userId: 'admin2', roleId: CUSTOM_ROLE.id }, repos)
    expect(result.ok).toBe(true)
    expect(fakeStore.user.update).toHaveBeenCalled()
  })

  it('updateUser: ADMIN hệ thống được gán vai trò ADMIN', async () => {
    const result = await updateUser({ staffId: 'admin1', userId: 'staff', roleId: ADMIN_ROLE.id }, repos)
    expect(result.ok).toBe(true)
  })

  it('resetUserPassword: non-ADMIN không được đặt lại mật khẩu tài khoản ADMIN', async () => {
    const result = await resetUserPassword({ staffId: 'staff', userId: 'admin2', newPassword: 'newpass123' }, repos)
    expect(result).toEqual({ ok: false, error: { code: 'FORBIDDEN' } })
    expect(fakeStore.user.update).not.toHaveBeenCalled()
  })

  it('resetUserPassword: ADMIN hệ thống được đặt lại mật khẩu tài khoản ADMIN', async () => {
    const result = await resetUserPassword({ staffId: 'admin1', userId: 'admin2', newPassword: 'newpass123' }, repos)
    expect(result.ok).toBe(true)
    expect(fakeStore.user.update).toHaveBeenCalled()
  })
})
