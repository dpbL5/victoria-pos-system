// ── Use-case: updateUser — cập nhật tài khoản nhân viên ─────
import { err, ok } from '@/lib/shared/result'
import type { DomainError, Result } from '@/lib/shared/result'
import { runInTransaction } from '@/lib/infrastructure/db-helpers'
import type { HttpErrorInfo } from '@/lib/infrastructure/api-helpers'
import type { Repositories } from '@/lib/infrastructure/repositories'
import { repositories } from '@/lib/infrastructure/repositories'
import { isSuperuserRole } from '@/lib/shared/permissions'
import type { UserListItem } from '../ports'

export interface UpdateUserInput {
  staffId: string
  userId: string
  fullName?: string
  /** null = gỡ vai trò ("Chưa phân vai") */
  roleId?: string | null
  isActive?: boolean
}

export interface UpdateUserResult {
  user: UserListItem
}

export async function updateUser(
  input: UpdateUserInput,
  deps: Repositories = repositories
): Promise<Result<UpdateUserResult>> {
  const existing = await deps.user.findById(input.userId)
  if (!existing) return err('USER_NOT_FOUND')

  const actor = await deps.user.findById(input.staffId)
  const actorIsSuperuser = isSuperuserRole(actor?.role)
  const existingIsSuperuser = isSuperuserRole(existing.role)

  // Chỉ ADMIN hệ thống mới được sửa / đổi vai trò tài khoản ADMIN
  if (existingIsSuperuser && !actorIsSuperuser) return err('FORBIDDEN')

  let nextIsSuperuser = existingIsSuperuser
  if (input.roleId !== undefined) {
    if (input.roleId === null) {
      nextIsSuperuser = false
    } else {
      const nextRole = await deps.role.findById(input.roleId)
      if (!nextRole) return err('ROLE_NOT_FOUND')
      nextIsSuperuser = nextRole.key === 'ADMIN'
      // Chỉ ADMIN hệ thống mới được gán vai trò ADMIN
      if (nextIsSuperuser && !actorIsSuperuser) return err('FORBIDDEN')
    }
  }

  // Chặn hạ / vô hiệu hoá ADMIN đang hoạt động cuối cùng
  const removesActiveAdmin = existingIsSuperuser && existing.isActive
    && (!nextIsSuperuser || input.isActive === false)
  if (removesActiveAdmin) {
    const otherAdmins = await deps.user.countActiveAdminsExcluding(input.userId)
    if (otherAdmins === 0) return err('LAST_ADMIN')
  }

  // Chặn vô hiệu hoá nhân viên đang tham gia ca mở
  if (input.isActive === false) {
    const activeParticipants = await deps.user.findActiveOpenShiftParticipants(input.userId)
    if (activeParticipants.length > 0) {
      return err('USER_IN_OPEN_SHIFT')
    }
  }

  const result = await runInTransaction(async (tx) => {
    const user = await tx.user.update(
      input.userId,
      {
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        ...(input.roleId !== undefined ? { roleId: input.roleId } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      }
    )

    await tx.audit.append({
      userId: input.staffId,
      action: 'USER_UPDATE',
      entityType: 'User',
      entityId: input.userId,
      details: {
        targetUsername: existing.username,
        before: {
          fullName: existing.fullName,
          roleId: existing.roleId,
          roleName: existing.role?.name ?? null,
          isActive: existing.isActive,
        },
        after: {
          fullName: user.fullName,
          roleId: user.roleId,
          roleName: user.role?.name ?? null,
          isActive: user.isActive,
        },
      },
    })

    return user
  })

  if (!result.ok) return result
  return ok({ user: result.value })
}

export function mapUpdateUserError(error: DomainError): HttpErrorInfo {
  switch (error.code) {
    case 'USER_NOT_FOUND':
      return { code: 'USER_NOT_FOUND', message: 'Không tìm thấy người dùng', status: 404 }
    case 'ROLE_NOT_FOUND':
      return { code: 'ROLE_NOT_FOUND', message: 'Vai trò không tồn tại', status: 400 }
    case 'FORBIDDEN':
      return { code: 'FORBIDDEN', message: 'Chỉ quản trị viên hệ thống mới được quản lý tài khoản ADMIN', status: 403 }
    case 'LAST_ADMIN':
      return { code: 'LAST_ADMIN', message: 'Phải giữ lại ít nhất một quản trị viên', status: 409 }
    case 'USER_IN_OPEN_SHIFT':
      return {
        code: 'USER_IN_OPEN_SHIFT',
        message: 'Không thể vô hiệu hoá nhân viên đang trong ca làm. Vui lòng đưa nhân viên rời ca trước khi khoá tài khoản.',
        status: 409,
      }
    default:
      return { code: 'UNKNOWN', message: 'Lỗi máy chủ', status: 500 }
  }
}
