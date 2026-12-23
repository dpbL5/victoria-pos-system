// ── Ports — repository interfaces cho domain memberships ─────
import type { Prisma } from '@/generated/prisma/client'

export type MembershipWithPlan = Prisma.MembershipGetPayload<{ include: { plan: true } }>
export type MembershipWithPlanAndHold = Prisma.MembershipGetPayload<{
  include: { plan: true; hold: true }
}>
export type MembershipHoldRecord = Prisma.MembershipHoldGetPayload<object>
export type PlanRecord = Prisma.MembershipPlanGetPayload<object>
export type CustomerRecord = Prisma.CustomerGetPayload<object>

/** Dòng hội viên đang giữ locker (kèm kỳ hạn + bảo lưu) — GET /api/lockers */
export interface LockerHolderRow {
  customerId: string
  fullName: string
  phone: string | null
  membershipId: string
  startsAt: Date
  expiresAt: Date
  hold: { startedAt: Date; resumeAt: Date; cancelledAt: Date | null } | null
}
/** Dòng khách hàng trong danh sách — notes cố ý loại ra (có thể chứa PII) */
export type CustomerListRow = Prisma.CustomerGetPayload<{
  select: {
    id: true
    fullName: true
    phone: true
    type: true
    totalHoursPlayed: true
    totalSpent: true
    createdAt: true
    updatedAt: true
  }
}>

export interface MembershipRepository {
  /** Membership ACTIVE mới nhất của khách hàng (không filter thời gian) */
  findLatest(customerId: string): Promise<MembershipWithPlan | null>
  /** Membership còn hiệu lực tại thời điểm `at` (loại kỳ đang bảo lưu) */
  findActive(customerId: string, at: Date): Promise<MembershipWithPlan | null>
  /** Membership theo id kèm plan + hold */
  findById(id: string): Promise<MembershipWithPlanAndHold | null>
  create(data: {
    customerId: string
    planId: string
    startsAt: Date
    expiresAt: Date
    status: 'ACTIVE'
    hasLocker?: boolean
  }): Promise<MembershipWithPlan>
  /** Huỷ hiệu lực kỳ hội viên đang ACTIVE — dùng khi void hoá đơn phí hội viên */
  cancel(id: string): Promise<{ count: number }>
  /** Lịch sử membership (include customer + plan, orderBy startsAt desc) — GET /api/memberships */
  findManyByCustomer(customerId?: string): Promise<MembershipWithPlanAndHold[]>
  /** Cập nhật ngày hết hạn — bảo lưu cộng hạn / huỷ sớm co hạn */
  updateExpiresAt(id: string, expiresAt: Date): Promise<void>
  /** Hold đang hiệu lực của khách tại `at` (chưa huỷ, trong khoảng startedAt..resumeAt) */
  findActiveHold(customerId: string, at: Date): Promise<MembershipHoldRecord | null>
  findHoldByMembership(membershipId: string): Promise<MembershipHoldRecord | null>
  findHoldById(id: string): Promise<MembershipHoldRecord | null>
  createHold(data: {
    membershipId: string
    customerId: string
    months: number
    feePerMonth: number
    totalFee: number
    startedAt: Date
    resumeAt: Date
    originalExpiresAt: Date
    extendedExpiresAt: Date
    invoiceId?: string | null
    notes?: string | null
  }): Promise<MembershipHoldRecord>
  cancelHold(
    holdId: string,
    data: { cancelledAt: Date; cancelledBy: string | null; cancelledExpiresAt: Date }
  ): Promise<void>
  /** Gán invoiceId cho hold sau khi tạo hoá đơn phí bảo lưu */
  setHoldInvoice(holdId: string, invoiceId: string): Promise<void>
  /**
   * Đảo ngược bảo lưu khi void hoá đơn phí bảo lưu: co hạn theo tháng tròn thực tế
   * và đánh dấu huỷ. Trả { count: 0 } nếu hold không còn voidable (đã huỷ/hết hạn).
   */
  reverseHoldOnVoid(holdId: string, at: Date, staffId: string): Promise<{ count: number }>
  /**
   * Dịch chuyển (cộng/trừ tháng) các kỳ ACTIVE nối sau kỳ bị bảo lưu
   * (startsAt >= minStartsAt) để chuỗi kỳ hạn không bị chồng lấn khi bảo lưu/huỷ sớm.
   */
  shiftFutureMemberships(customerId: string, minStartsAt: Date, monthsDelta: number): Promise<void>
  /** Số hội viên (distinct) đang giữ locker còn hạn tại `at` — loại trừ 1 khách khi gia hạn */
  countLockerHolders(at: Date, excludeCustomerId?: string): Promise<number>
  /** Danh sách hội viên đang giữ locker còn hạn (dedupe theo khách) — GET /api/lockers */
  listLockerHolders(at: Date): Promise<LockerHolderRow[]>
}

export interface MembershipPlanRepository {
  findById(id: string): Promise<PlanRecord | null>
  /** Danh sách gói (orderBy isActive desc, price asc) — GET /api/membership-plans */
  findMany(): Promise<PlanRecord[]>
  create(data: { name: string; durationMonths: number; price: number }): Promise<PlanRecord>
  update(id: string, data: { name?: string; durationMonths?: number; price?: number; isActive?: boolean }): Promise<PlanRecord>
  /** Số membership đang dùng gói — soft-delete check */
  countUsage(planId: string): Promise<number>
  delete(id: string): Promise<void>
}

export interface CustomerListInput {
  search?: string
  type?: 'WALK_IN' | 'MEMBER'
  skip: number
  take: number
}

export interface CustomerListResult {
  rows: CustomerListRow[]
  total: number
}

export interface CustomerRepository {
  /** Customer chưa bị xoá mềm (deletedAt null) */
  findById(id: string): Promise<CustomerRecord | null>
  /** Customer bất kể đã xoá hay chưa — dùng trong use-case xoá để phân biệt trạng thái */
  findByIdIncludingDeleted(id: string): Promise<CustomerRecord | null>
  /** Chi tiết khách + _count.sessions — GET /api/customers/[id] */
  findByIdWithCount(id: string): Promise<(CustomerRecord & { _count: { sessions: number } }) | null>
  /** Tìm khách theo SĐT (chưa bị xoá) — dùng chống đăng ký hội viên trùng (idempotency) */
  findByPhone(phone: string): Promise<CustomerRecord | null>
  create(data: {
    fullName: string
    phone?: string | null
    type: 'MEMBER' | 'WALK_IN'
  }): Promise<CustomerRecord>
  /** Danh sách khách (search/type + phân trang) — GET /api/customers */
  findMany(input: CustomerListInput): Promise<CustomerListResult>
  /** Cập nhật hồ sơ khách (phone rỗng → null) — PUT /api/customers/[id] */
  update(id: string, data: { fullName?: string; phone?: string | null; notes?: string }): Promise<CustomerRecord>
  /** Xoá mềm: set deletedAt — hội viên ẩn khỏi list/tìm kiếm nhưng giữ lịch sử tài chính */
  softDelete(id: string, at: Date): Promise<void>
  /** Cộng totalSpent; setTypeMember = true cũng đổi type sang MEMBER (khi gia hạn) */
  addSpend(customerId: string, amount: number, setTypeMember?: boolean): Promise<void>
  /** Cộng totalHoursPlayed + totalSpent (sau checkout) */
  recordPlay(customerId: string, input: { hours: number; spent: number }): Promise<void>
  /** Đếm khách vãng lai tạo trong khoảng thời gian (đặt tên khách #001...) */
  countWalkInsBetween(from: Date, to: Date): Promise<number>
}
