// ── Adapter: implement membership/customer repositories bằng Prisma ─────
import type { CustomerStore, MembershipStore } from '../store-types'
import {
  addMonthsKeepingDay,
  calculateEarlyCancelExpiresAt,
  findActiveMembership,
  findLatestMembership,
} from '@/lib/memberships/helpers'
import type {
  CustomerRepository,
  MembershipPlanRepository,
  MembershipRepository,
} from '@/lib/memberships/ports'

type MembershipAdapterStore = MembershipStore

async function shiftFutureMemberships(
  store: MembershipAdapterStore,
  customerId: string,
  minStartsAt: Date,
  monthsDelta: number
) {
  if (monthsDelta === 0) return
  const rows = await store.membership.findMany({
    where: { customerId, status: 'ACTIVE', startsAt: { gte: minStartsAt } },
    select: { id: true, startsAt: true, expiresAt: true },
  })
  for (const row of rows) {
    await store.membership.update({
      where: { id: row.id },
      data: {
        startsAt: addMonthsKeepingDay(row.startsAt, monthsDelta),
        expiresAt: addMonthsKeepingDay(row.expiresAt, monthsDelta),
      },
    })
  }
}

export function createMembershipRepository(store: MembershipStore): MembershipRepository {
  return {
    findLatest: (customerId) => findLatestMembership(store, customerId),
    findActive: (customerId, at) => findActiveMembership(store, customerId, at),
    async findById(id) {
      return store.membership.findUnique({
        where: { id },
        include: { plan: true, hold: true },
      })
    },
    async create(data) {
      return store.membership.create({ data, include: { plan: true } })
    },
    async cancel(id) {
      return store.membership.updateMany({
        where: { id, status: 'ACTIVE' },
        data: { status: 'CANCELLED' },
      })
    },
    async findManyByCustomer(customerId) {
      return store.membership.findMany({
        where: customerId ? { customerId } : {},
        include: {
          customer: { select: { id: true, fullName: true, phone: true, type: true } },
          plan: true,
          hold: true,
        },
        orderBy: { startsAt: 'desc' },
      })
    },
    async updateExpiresAt(id, expiresAt) {
      await store.membership.update({ where: { id }, data: { expiresAt } })
    },
    async findActiveHold(customerId, at) {
      return store.membershipHold.findFirst({
        where: {
          customerId,
          cancelledAt: null,
          startedAt: { lte: at },
          resumeAt: { gt: at },
          membership: { status: 'ACTIVE' },
        },
        orderBy: { resumeAt: 'desc' },
      })
    },
    async findHoldByMembership(membershipId) {
      return store.membershipHold.findUnique({ where: { membershipId } })
    },
    async findHoldById(id) {
      return store.membershipHold.findUnique({ where: { id } })
    },
    async createHold(data) {
      return store.membershipHold.create({ data })
    },
    async cancelHold(holdId, data) {
      await store.membershipHold.update({
        where: { id: holdId },
        data: {
          cancelledAt: data.cancelledAt,
          cancelledBy: data.cancelledBy,
          cancelledExpiresAt: data.cancelledExpiresAt,
        },
      })
    },
    async setHoldInvoice(holdId, invoiceId) {
      await store.membershipHold.update({
        where: { id: holdId },
        data: { invoiceId },
      })
    },
    async reverseHoldOnVoid(holdId, at, staffId) {
      const hold = await store.membershipHold.findUnique({ where: { id: holdId } })
      if (!hold || hold.cancelledAt || at >= hold.resumeAt) return { count: 0 }
      const { usedMonths, expiresAt } = calculateEarlyCancelExpiresAt(hold, at)
      await store.membership.update({
        where: { id: hold.membershipId },
        data: { expiresAt },
      })
      await store.membershipHold.update({
        where: { id: hold.id },
        data: { cancelledAt: at, cancelledBy: staffId, cancelledExpiresAt: expiresAt },
      })
      await shiftFutureMemberships(
        store,
        hold.customerId,
        hold.extendedExpiresAt,
        usedMonths - hold.months
      )
      return { count: 1 }
    },
    async shiftFutureMemberships(customerId, minStartsAt, monthsDelta) {
      await shiftFutureMemberships(store, customerId, minStartsAt, monthsDelta)
    },
    async countLockerHolders(at, excludeCustomerId) {
      const rows = await store.membership.findMany({
        where: {
          hasLocker: true,
          status: 'ACTIVE',
          expiresAt: { gt: at },
          ...(excludeCustomerId ? { customerId: { not: excludeCustomerId } } : {}),
        },
        select: { customerId: true },
        distinct: ['customerId'],
      })
      return rows.length
    },
    async listLockerHolders(at) {
      const rows = await store.membership.findMany({
        where: { hasLocker: true, status: 'ACTIVE', expiresAt: { gt: at } },
        select: {
          id: true,
          customerId: true,
          startsAt: true,
          expiresAt: true,
          customer: { select: { id: true, fullName: true, phone: true } },
          hold: { select: { startedAt: true, resumeAt: true, cancelledAt: true } },
        },
        orderBy: { expiresAt: 'desc' },
      })
      const seen = new Set<string>()
      const holders = []
      for (const row of rows) {
        if (seen.has(row.customerId)) continue
        seen.add(row.customerId)
        holders.push({
          customerId: row.customerId,
          fullName: row.customer.fullName,
          phone: row.customer.phone,
          membershipId: row.id,
          startsAt: row.startsAt,
          expiresAt: row.expiresAt,
          hold: row.hold,
        })
      }
      return holders
    },
  }
}

export function createMembershipPlanRepository(store: MembershipStore): MembershipPlanRepository {
  return {
    async findById(id) {
      const plan = await store.membershipPlan.findUnique({ where: { id } })
      return plan
    },
    async findMany() {
      return store.membershipPlan.findMany({
        orderBy: [{ isActive: 'desc' }, { price: 'asc' }],
      })
    },
    async create(data) {
      return store.membershipPlan.create({ data })
    },
    async update(id, data) {
      return store.membershipPlan.update({ where: { id }, data })
    },
    async countUsage(planId) {
      return store.membership.count({ where: { planId } })
    },
    async delete(id) {
      await store.membershipPlan.delete({ where: { id } })
    },
  }
}

export function createCustomerRepository(store: CustomerStore): CustomerRepository {
  return {
    findById: (id) => store.customer.findUnique({ where: { id, deletedAt: null } }),
    findByIdIncludingDeleted: (id) => store.customer.findUnique({ where: { id } }),
    findByPhone: (phone) =>
      store.customer.findFirst({
        where: { phone, deletedAt: null },
        orderBy: { createdAt: 'asc' },
      }),
    async findByIdWithCount(id) {
      return store.customer.findUnique({
        where: { id },
        select: {
          id: true,
          fullName: true,
          phone: true,
          type: true,
          totalHoursPlayed: true,
          totalSpent: true,
          notes: true,
          deletedAt: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { sessions: true } },
        },
      })
    },
    async create(data) {
      return store.customer.create({ data })
    },
    async findMany(input) {
      const where: Record<string, unknown> = { deletedAt: null }
      if (input.search) {
        where.OR = [
          { fullName: { contains: input.search, mode: 'insensitive' } },
          { phone: { contains: input.search } },
        ]
      }
      if (input.type) where.type = input.type

      const [rows, total] = await Promise.all([
        store.customer.findMany({
          where,
          select: {
            id: true,
            fullName: true,
            phone: true,
            type: true,
            totalHoursPlayed: true,
            totalSpent: true,
            createdAt: true,
            updatedAt: true,
            // notes intentionally excluded from list view — may contain PII
          },
          skip: input.skip,
          take: input.take,
          orderBy: { createdAt: 'desc' },
        }),
        store.customer.count({ where }),
      ])
      return { rows, total }
    },
    async update(id, data) {
      return store.customer.update({ where: { id }, data })
    },
    async softDelete(id, at) {
      await store.customer.update({
        where: { id },
        data: { deletedAt: at },
      })
    },
    async addSpend(customerId, amount, setTypeMember = false) {
      await store.customer.update({
        where: { id: customerId },
        data: {
          ...(setTypeMember ? { type: 'MEMBER' } : {}),
          totalSpent: { increment: amount },
        },
      })
    },

    async recordPlay(customerId, input) {
      await store.customer.update({
        where: { id: customerId },
        data: {
          totalHoursPlayed: { increment: input.hours },
          totalSpent: { increment: input.spent },
        },
      })
    },

    async countWalkInsBetween(from, to) {
      return store.customer.count({
        where: {
          type: 'WALK_IN',
          phone: null,
          createdAt: { gte: from, lt: to },
        },
      })
    },
  }
}
