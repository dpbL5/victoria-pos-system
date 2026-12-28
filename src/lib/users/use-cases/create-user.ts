// ── Use-case: createUser — tạo tài khoản nhân viên ─────
import { err, ok } from '@/lib/shared/result'
import type { DomainError, Result } from '@/lib/shared/result'
import { runInTransaction } from '@/lib/infrastructure/db-helpers'
import type { HttpErrorInfo } from '@/lib/infrastructure/api-helpers'
import type { Repositories } from '@/lib/infrastructure/repositories'
import { repositories } from '@/lib/infrastructure/repositories'
import { isSuperuserRole } from '@/lib/shared/permissions'
import bcrypt from 'bcryptjs'
import type { UserListItem } from '../ports'

export interface CreateUserInput {
  staffId: string
  username: string
  password: string
  fullName: string
  /** null = "Chưa phân vai" */
  roleId: string | null
}

export interface CreateUserResult {
  user: UserListItem
}

export async function createUser(
  input: CreateUserInput,
  deps: Repositories = repositories
): Promise<Result<CreateUserResult>> {
  const existing = await deps.user.findByUsername(input.username)
  if (existing) return err('USERNAME_EXISTS')

  // Chỉ ADMIN hệ thống mới được gán vai trò ADMIN — chặn leo thang đặc quyền qua users.create
  if (input.roleId) {
    const role = await deps.role.findById(input.roleId)
    if (!role) return err('ROLE_NOT_FOUND')
    const actor = await deps.user.findById(input.staffId)
    if (role.key === 'ADMIN' && !isSuperuserRole(actor?.role)) return err('FORBIDDEN')
  }

  const passwordHash = await bcrypt.hash(input.password, 12)

  const result = await runInTransaction(async (tx) => {
    const user = await tx.user.create({
      username: input.username,
      passwordHash,
      fullName: input.fullName,
      roleId: input.roleId,
    })

    await tx.audit.append({
      userId: input.staffId,
      action: 'USER_CREATE',
      entityType: 'User',
      entityId: user.id,
      details: {
        username: user.username,
        fullName: user.fullName,
        roleId: user.roleId,
        roleName: user.role?.name ?? null,
        isActive: user.isActive,
      },
    })

    return user
  })

  if (!result.ok) return result
  return ok({ user: result.value })
}

export function mapCreateUserError(error: DomainError): HttpErrorInfo {
  switch (error.code) {
    case 'USERNAME_EXISTS':
      return { code: 'USERNAME_EXISTS', message: 'Tên đăng nhập đã tồn tại', status: 400 }
    case 'ROLE_NOT_FOUND':
      return { code: 'ROLE_NOT_FOUND', message: 'Vai trò không tồn tại', status: 400 }
    case 'FORBIDDEN':
      return { code: 'FORBIDDEN', message: 'Chỉ quản trị viên hệ thống mới được gán vai trò ADMIN', status: 403 }
    default:
      return { code: 'UNKNOWN', message: 'Lỗi máy chủ', status: 500 }
  }
}
