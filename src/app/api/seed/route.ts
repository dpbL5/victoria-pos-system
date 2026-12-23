import { NextResponse } from 'next/server'
import { prisma } from '@/lib/infrastructure/prisma'
import { requireSuperuser } from '@/lib/shared/auth'
import bcrypt from 'bcryptjs'
import { randomBytes } from 'crypto'

function generatePassword(): string {
  return randomBytes(8).toString('hex') // 16-char random hex
}

export async function POST() {
  // Chỉ admin mới được seed
  try {
    await requireSuperuser()
  } catch {
    return NextResponse.json({ success: false, error: 'Không có quyền' }, { status: 403 })
  }

  if (process.env.NODE_ENV === 'production') {
    return NextResponse.json({ success: false, error: 'Không khả dụng trong môi trường production' }, { status: 403 })
  }

  try {
    const adminPassword = process.env.SEED_ADMIN_PASSWORD || generatePassword()
    const adminHash = await bcrypt.hash(adminPassword, 12)

    const counts = await prisma.$transaction(async (tx) => {
      // Role hệ thống duy nhất — ADMIN
      const adminRole = await tx.role.upsert({
        where: { key: 'ADMIN' },
        update: { name: 'Quản trị viên', locked: true },
        create: { key: 'ADMIN', name: 'Quản trị viên', locked: true },
      })

      const admin = await tx.user.upsert({
        where: { username: 'admin' },
        update: {
          passwordHash: adminHash,
          fullName: 'Quản trị viên',
          roleId: adminRole.id,
          isActive: true,
        },
        create: {
          username: 'admin',
          passwordHash: adminHash,
          fullName: 'Quản trị viên',
          roleId: adminRole.id,
          isActive: true,
        },
      })

      await tx.appSetting.upsert({
        where: { key: 'PARKING_FEE_UNIT_PRICE' },
        update: {},
        create: {
          key: 'PARKING_FEE_UNIT_PRICE',
          value: '5000',
          label: 'Phí gửi xe (VNĐ/xe)',
        },
      })

      await tx.activityLog.deleteMany()
      await tx.stockMovement.deleteMany()
      await tx.payment.deleteMany()
      await tx.invoiceItem.deleteMany()
      await tx.booking.deleteMany()
      await tx.invoice.deleteMany()
      await tx.session.deleteMany()
      await tx.membership.deleteMany()
      await tx.shift.deleteMany()
      await tx.product.deleteMany()
      await tx.membershipPlan.deleteMany()
      await tx.pricingRule.deleteMany()
      await tx.customer.deleteMany()

      const membershipPlan = await tx.membershipPlan.create({
        data: {
          name: 'Gói tháng tiêu chuẩn',
          durationMonths: 1,
          price: 1200000,
        },
      })

      const now = new Date()
      const nextMonth = new Date(now)
      nextMonth.setMonth(nextMonth.getMonth() + 1)

      const [walkInA, memberB, memberC, expiredMemberD, walkInE] = await Promise.all([
        tx.customer.create({ data: { fullName: 'Nguyễn Văn A', phone: '0912345678', type: 'WALK_IN' } }),
        tx.customer.create({ data: { fullName: 'Trần Thị B', phone: '0987654321', type: 'MEMBER', totalHoursPlayed: 15, totalSpent: 1200000 } }),
        tx.customer.create({ data: { fullName: 'Lê Văn C', phone: '0905123456', type: 'MEMBER', totalHoursPlayed: 25, totalSpent: 1200000 } }),
        tx.customer.create({ data: { fullName: 'Phạm Thị D', phone: '0909876543', type: 'MEMBER', totalHoursPlayed: 80, totalSpent: 1200000 } }),
        tx.customer.create({ data: { fullName: 'Hoàng Văn E', phone: '0913555777', type: 'WALK_IN' } }),
      ])

      const expiredStart = new Date(now)
      expiredStart.setMonth(expiredStart.getMonth() - 2)
      const expiredEnd = new Date(now)
      expiredEnd.setMonth(expiredEnd.getMonth() - 1)

      await Promise.all([
        tx.membership.create({
          data: {
            customerId: memberB.id,
            planId: membershipPlan.id,
            startsAt: now,
            expiresAt: nextMonth,
          },
        }),
        tx.membership.create({
          data: {
            customerId: memberC.id,
            planId: membershipPlan.id,
            startsAt: now,
            expiresAt: nextMonth,
          },
        }),
        tx.membership.create({
          data: {
            customerId: expiredMemberD.id,
            planId: membershipPlan.id,
            startsAt: expiredStart,
            expiresAt: expiredEnd,
          },
        }),
      ])

      await Promise.all([
        tx.pricingRule.create({
          data: {
            name: 'Ngày thường trước 17:00',
            daysOfWeek: [1, 2, 3, 4, 5],
            hourFrom: 0,
            hourTo: 17,
            ratePerHour: 150000,
            dayType: 'WEEKDAY',
            effectiveFrom: new Date('2026-01-01'),
          },
        }),
        tx.pricingRule.create({
          data: {
            name: 'Ngày thường từ 17:00',
            daysOfWeek: [1, 2, 3, 4, 5],
            hourFrom: 17,
            hourTo: 24,
            ratePerHour: 180000,
            dayType: 'WEEKDAY',
            effectiveFrom: new Date('2026-01-01'),
          },
        }),
        tx.pricingRule.create({
          data: {
            name: 'Cuối tuần',
            daysOfWeek: [0, 6],
            hourFrom: 0,
            hourTo: 24,
            ratePerHour: 200000,
            dayType: 'WEEKEND',
            effectiveFrom: new Date('2026-01-01'),
          },
        }),
      ])

      const products = await Promise.all([
        tx.product.create({
          data: {
            name: 'Nước suối',
            sku: 'DRINK-WATER',
            type: 'PRODUCT',
            price: 10000,
            stockQuantity: 50,
            minStockLevel: 10,
          },
        }),
        tx.product.create({
          data: {
            name: 'Nước điện giải',
            sku: 'DRINK-ION',
            type: 'PRODUCT',
            price: 20000,
            stockQuantity: 30,
            minStockLevel: 10,
          },
        }),
        tx.product.create({
          data: {
            name: 'Thuê cung nâng cao',
            sku: 'SERVICE-BOW-ADV',
            type: 'SERVICE',
            price: 50000,
          },
        }),
      ])

      await Promise.all(
        products
          .filter((product) => product.type === 'PRODUCT' && product.stockQuantity > 0)
          .map((product) =>
            tx.stockMovement.create({
              data: {
                productId: product.id,
                staffId: admin.id,
                type: 'RESTOCK',
                quantity: product.stockQuantity,
                reason: 'Seed tồn đầu kỳ',
              },
            })
          )
      )

      return {
        customers: [walkInA, memberB, memberC, expiredMemberD, walkInE].length,
        membershipPlans: 1,
        pricingRules: 3,
        products: products.length,
      }
    }, { timeout: 20_000, maxWait: 10_000 })

    return NextResponse.json({
      success: true,
      message: 'Seed hoàn tất! Lưu lại mật khẩu — chúng sẽ không hiển thị lại.',
      accounts: [
        { role: 'Admin', username: 'admin', password: adminPassword },
      ],
      counts,
    })
  } catch (error) {
    console.error('Seed error:', error)
    return NextResponse.json({ success: false, error: 'Lỗi máy chủ' }, { status: 500 })
  }
}
