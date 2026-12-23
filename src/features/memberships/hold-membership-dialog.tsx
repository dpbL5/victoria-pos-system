'use client'

import { useEffect, useState } from 'react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Label, Select, Textarea } from '@/components/ui/input'
import { useToast } from '@/components/ui/toast'
import { useApi } from '@/hooks/use-api'
import { apiJson, jsonRequest } from '@/lib/api'
import { money, formatDay } from '@/features/pos/format'
import { PaymentMethodPicker } from '@/features/pos/payment-method-picker'
import type { PaymentMethod } from '@/features/pos/types'

export interface HoldMembershipTarget {
  membershipId: string
  customerName: string
  expiresAt: string
}

function addMonthsClamped(date: Date, months: number): Date {
  const result = new Date(date)
  const originalDay = result.getDate()
  result.setDate(1)
  result.setMonth(result.getMonth() + months)
  const lastDay = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate()
  result.setDate(Math.min(originalDay, lastDay))
  return result
}

/**
 * Modal bảo lưu hội viên — tạm dừng quyền hội viên N tháng (1–3),
 * cộng hạn expiresAt, thu phí = số tháng × phí bảo lưu/tháng.
 */
export function HoldMembershipDialog({
  target,
  submitting,
  setSubmitting,
  onClose,
  onDone,
}: {
  target: HoldMembershipTarget | null
  submitting: boolean
  setSubmitting: (value: boolean) => void
  onClose: () => void
  onDone: () => Promise<void>
}) {
  const { error: notifyError } = useToast()
  const [months, setMonths] = useState('1')
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH')
  const [notes, setNotes] = useState('')

  const { data: feeData } = useApi<{ key: string; value: string; label: string | null }>(
    target ? '/api/settings?key=MEMBERSHIP_HOLD_FEE_PER_MONTH' : null,
    { dedupingInterval: 300_000, revalidateOnFocus: false }
  )

  useEffect(() => {
    if (!target) return
    /* eslint-disable react-hooks/set-state-in-effect */
    setMonths('1')
    setPaymentMethod('CASH')
    setNotes('')
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [target])

  const feeRaw = feeData?.data?.value ?? ''
  const feePerMonth = Number(feeRaw)
  const feeConfigured = feeRaw.trim() !== '' && Number.isFinite(feePerMonth) && feePerMonth >= 0
  const monthCount = Number(months)
  const totalFee = feeConfigured ? monthCount * feePerMonth : 0
  const newExpiresAt = target
    ? addMonthsClamped(new Date(target.expiresAt), monthCount)
    : null

  const submit = async () => {
    if (!target) return
    if (!feeConfigured) {
      notifyError('Chưa cấu hình phí bảo lưu trong Cài đặt')
      return
    }

    setSubmitting(true)
    try {
      const data = await apiJson(`/api/memberships/${target.membershipId}/hold`, jsonRequest({
        months: monthCount,
        paymentMethod,
        notes: notes.trim() || undefined,
      }))
      if (!data.success) {
        notifyError(data.error || 'Không bảo lưu được hội viên')
        return
      }
      await onDone()
    } catch {
      notifyError('Lỗi kết nối máy chủ')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={!!target}
      onClose={onClose}
      title={target ? `Bảo lưu - ${target.customerName}` : 'Bảo lưu hội viên'}
      description="Tạm dừng quyền hội viên và cộng thêm thời hạn"
      footer={
        <Button
          variant="yellow"
          size="lg"
          fullWidth
          disabled={submitting || !feeConfigured}
          onClick={submit}
        >
          {submitting ? 'Đang bảo lưu...' : 'Thu phí & bảo lưu'}
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-950">
          <p className="text-sm font-semibold text-zinc-950 dark:text-white">
            {target?.customerName}
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Hết hạn hiện tại: {target ? formatDay(target.expiresAt) : '—'}
          </p>
        </div>

        <div>
          <Label htmlFor="hold-months" required>Thời gian bảo lưu</Label>
          <Select
            id="hold-months"
            value={months}
            onChange={(event) => setMonths(event.target.value)}
          >
            <option value="1">1 tháng</option>
            <option value="2">2 tháng</option>
            <option value="3">3 tháng</option>
          </Select>
        </div>

        {!feeConfigured ? (
          <p className="rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger">
            Chưa cấu hình phí bảo lưu. Vào Cài đặt để nhập phí bảo lưu/tháng.
          </p>
        ) : null}

        <PaymentMethodPicker
          key={months}
          id="hold-payment"
          label="Phương thức thanh toán"
          amount={totalFee}
          method={paymentMethod}
          onMethodChange={setPaymentMethod}
        />

        <div>
          <Label htmlFor="hold-notes">Ghi chú</Label>
          <Textarea
            id="hold-notes"
            rows={2}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </div>

        <div className="space-y-1 rounded-xl border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-950">
          {feeConfigured ? (
            <div className="flex justify-between text-xs text-zinc-500 dark:text-zinc-400">
              <span>{monthCount} tháng × {money(feePerMonth)}/tháng</span>
              <span>{money(totalFee)}</span>
            </div>
          ) : null}
          <div className="flex justify-between text-sm">
            <span className="text-zinc-500 dark:text-zinc-400">Tổng thu</span>
            <span className="font-semibold text-zinc-950 dark:text-white">{money(totalFee)}</span>
          </div>
          {newExpiresAt ? (
            <p className="pt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Hạn mới dự kiến: {formatDay(newExpiresAt.toISOString())} (+{monthCount} tháng)
            </p>
          ) : null}
        </div>

        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Mỗi kỳ hạn chỉ được bảo lưu 1 lần. Phí không hoàn lại nếu huỷ bảo lưu sớm.
        </p>
      </div>
    </Modal>
  )
}
