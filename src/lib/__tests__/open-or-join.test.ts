import { beforeEach, describe, expect, it, vi } from 'vitest'

const fakeRepos = vi.hoisted(() => ({
  shift: {
    findOpenForStaff: vi.fn(),
    findOpenOperational: vi.fn(),
    upsertParticipant: vi.fn(),
    findByIdOrThrow: vi.fn(),
    createWithLead: vi.fn(),
  },
  audit: { append: vi.fn() },
}))

vi.mock('@/lib/infrastructure/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/infrastructure/db-helpers', () => {
  class RollbackSignal {
    constructor(readonly error: { code: string; detail?: string }) {}
  }
  return {
    RollbackSignal,
    fail: (code: string, detail?: string): never => {
      throw new RollbackSignal({ code, detail })
    },
    runInTransaction: async (work: (repos: typeof fakeRepos) => Promise<unknown>) => {
      try {
        return { ok: true as const, value: await work(fakeRepos) }
      } catch (error) {
        if (error instanceof RollbackSignal) {
          return { ok: false as const, error: error.error }
        }
        throw error
      }
    },
  }
})

import { openOrJoinShift, mapOpenOrJoinShiftError } from '@/lib/shifts'

const shiftRow = {
  id: 'shift-1',
  staffId: 'staff-1',
  openSlot: 'OPERATIONAL',
  openedAt: new Date('2026-10-19T10:00:00+07:00'),
  closedAt: null,
  openingCash: 100_000,
  closingCash: null,
  expectedCash: null,
  cashDifference: null,
  status: 'OPEN' as const,
  notes: null,
  staff: { id: 'staff-1', fullName: 'Nhân viên A' },
  participants: [],
}

describe('openOrJoinShift — tách quyền mở ca và tham gia ca', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fakeRepos.shift.findOpenForStaff.mockResolvedValue(null)
    fakeRepos.shift.findByIdOrThrow.mockResolvedValue(shiftRow)
    fakeRepos.shift.createWithLead.mockResolvedValue(shiftRow)
  })

  it('join-only: tham gia ca đang mở OK', async () => {
    fakeRepos.shift.findOpenOperational.mockResolvedValue(shiftRow)

    const result = await openOrJoinShift({
      staffId: 'staff-1',
      openingCash: 0,
      canOpen: false,
      canJoin: true,
    })

    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value.joined).toBe(true)
    expect(fakeRepos.shift.upsertParticipant).toHaveBeenCalledWith('shift-1', 'staff-1')
  })

  it('join-only: chưa có ca mở thì không được tạo ca', async () => {
    fakeRepos.shift.findOpenOperational.mockResolvedValue(null)

    const result = await openOrJoinShift({
      staffId: 'staff-1',
      openingCash: 0,
      canOpen: false,
      canJoin: true,
    })

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('SHIFT_OPEN_FORBIDDEN')
    expect(fakeRepos.shift.createWithLead).not.toHaveBeenCalled()
  })

  it('open-only: mở ca mới OK khi chưa có ca', async () => {
    fakeRepos.shift.findOpenOperational.mockResolvedValue(null)

    const result = await openOrJoinShift({
      staffId: 'staff-1',
      openingCash: 100_000,
      canOpen: true,
      canJoin: false,
    })

    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value.created).toBe(true)
    expect(fakeRepos.shift.createWithLead).toHaveBeenCalled()
  })

  it('open-only: có ca đang mở thì không được tham gia', async () => {
    fakeRepos.shift.findOpenOperational.mockResolvedValue(shiftRow)

    const result = await openOrJoinShift({
      staffId: 'staff-1',
      openingCash: 0,
      canOpen: true,
      canJoin: false,
    })

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('SHIFT_JOIN_FORBIDDEN')
    expect(fakeRepos.shift.upsertParticipant).not.toHaveBeenCalled()
  })

  it('map lỗi quyền mở/tham gia thành 403 với thông điệp rõ ràng', () => {
    expect(mapOpenOrJoinShiftError({ code: 'SHIFT_JOIN_FORBIDDEN' })).toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    })
    expect(mapOpenOrJoinShiftError({ code: 'SHIFT_OPEN_FORBIDDEN' })).toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    })
  })
})
