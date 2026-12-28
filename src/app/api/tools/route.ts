import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, requireMutationAuth } from '@/lib/shared/auth'
import { userHasPermission } from '@/lib/shared/auth'
import { repositories } from '@/lib/infrastructure/repositories'
import { createToolSchema } from '@/lib/tools'
import { groupPermissionKeys } from '@/lib/shared/permissions'

// Đọc danh sách dụng cụ: quản lý dụng cụ + đếm dụng cụ + đóng ca (đối soát)
const TOOL_READ_PERMISSIONS = [
  ...groupPermissionKeys('tools'),
  'tools.count',
  'shifts.close',
]

export async function GET() {
  try {
    const auth = await requireAuth()
    if (!userHasPermission(auth, ...TOOL_READ_PERMISSIONS)) {
      return NextResponse.json({ success: false, error: 'Không có quyền' }, { status: 403 })
    }

    const tools = await repositories.tool.findMany()

    return NextResponse.json({ success: true, data: tools })
  } catch (error) {
    if ((error as Error).message === 'UNAUTHORIZED') {
      return NextResponse.json({ success: false, error: 'Chưa đăng nhập' }, { status: 401 })
    }
    console.error('GET /api/tools error:', error)
    return NextResponse.json({ success: false, error: 'Lỗi máy chủ' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireMutationAuth(request)
    if (!userHasPermission(auth, 'tools.create')) {
      return NextResponse.json({ success: false, error: 'Chỉ quản trị viên được truy cập' }, { status: 403 })
    }

    const body = await request.json()
    const parsed = createToolSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0].message },
        { status: 400 }
      )
    }

    const tool = await repositories.tool.create(parsed.data)

    return NextResponse.json({ success: true, data: tool }, { status: 201 })
  } catch (error) {
    const message = (error as Error).message
    if (message === 'UNAUTHORIZED') {
      return NextResponse.json({ success: false, error: 'Chưa đăng nhập' }, { status: 401 })
    }
    if (message === 'FORBIDDEN') {
      return NextResponse.json({ success: false, error: 'Chỉ quản trị viên được truy cập' }, { status: 403 })
    }
    if (message === 'CSRF_MISMATCH') {
      return NextResponse.json({ success: false, error: 'Yêu cầu không hợp lệ (CSRF)' }, { status: 403 })
    }
    if (message === 'RATE_LIMITED') {
      return NextResponse.json({ success: false, error: 'Quá nhiều yêu cầu. Vui lòng thử lại sau.' }, { status: 429 })
    }
    console.error('POST /api/tools error:', error)
    return NextResponse.json({ success: false, error: 'Lỗi máy chủ' }, { status: 500 })
  }
}
