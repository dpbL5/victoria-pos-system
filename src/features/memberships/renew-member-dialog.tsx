'use client'

import { useEffect, useState } from 'react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Label, Select, Textarea } from '@/components/ui/input'
import { useToast } from '@/components/ui/toast'
import { useApi } from '@/hooks/use-api'
import { apiJson, jsonRequest } from '@/lib/api'
import { money, formatDay, toNumber } from '@/features/pos/format'
import { PaymentMethodPicker } from '@/features/pos/payment-method-picker'
import type { MembershipPlan, PaymentMethod } from '@/features/pos/types'

export type MemberStatus = 'ACTIVE' | 'HOLD' | 'EXPIRED' | 'NONE'

export interface RenewMemberInput {
  /** Khách cần gia hạn (chỉ id + name + status là bắt buộc) */
  id: string
  fullName: string
  membershipStatus: MemberStatus
  currentMembership?: { expiresAt: string; hasLocker?: boolean } | null
}

/**
 * Modal gia hạn hội viên — dùng chung cho trang danh sách hội viên và trang
 * chi tiết hội viên. Kỳ mới tự nối tiếp nếu hội viên còn hạn, bắt đầu từ
 * ngày đóng phí nếu đã hết hạn. Có thể thuê kèm locker (1 tủ) theo kỳ hạn.
 */
export function RenewMemberDialog({
  member,
  plans,
  submitting,
  setSubmitting,
  onClose,
  onDone,
}: {
  member: RenewMemberInput | null
  plans: MembershipPlan[]
  submitting: boolean
  setSubmitting: (value: boolean) => void
  onClose: () => void
  onDone: () => Promise<void>
}) {
  const { error: notifyError } = useToast()
  const [planId, setPlanId] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH')
  const [notes, setNotes] = useState('')
  const [locker, setLocker] = useState(false)

  const { data: lockerFeeData } = useApi<{ key: string; value: string; label: string | null }>(
    member ? '/api/settings?key=LOCKER_FEE_PER_MONTH' : null,
    { dedupingInterval: 300_000, revalidateOnFocus: false }
  )

  useEffect(() => {
    if (!member) return
    /* eslint-disable react-hooks/set-state-in-effect */
    setPlanId(plans[0]?.id ?? '')
    setPaymentMethod('CASH')
    setNotes('')
    // Hội viên đang giữ locker: gợi ý thuê tiếp (vẫn có thể bỏ chọn)
    setLocker(member?.membershipStatus === 'ACTIVE' && !!member.currentMembership?.hasLocker)
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [member, plans])

  const selectedPlan = plans.find((plan) => plan.id === planId)
  const durationMonths = selectedPlan?.durationMonths ?? 0
  const lockerFeeRaw = lockerFeeData?.data?.value ?? ''
  const lockerFeePerMonth = Number(lockerFeeRaw)
  const lockerConfigured = lockerFeeRaw.trim() !== ''
    && Number.isFinite(lockerFeePerMonth)
    && lockerFeePerMonth >= 0
  const lockerSelected = locker && lockerConfigured
  const lockerFee = lockerSelected ? durationMonths * lockerFeePerMonth : 0
  const totalAmount = toNumber(selectedPlan?.price) + lockerFee

  const submit = async () => {
    if (!member) return
    if (!planId) {
      notifyError('Chưa có gói hội viên')
      return
    }
    if (member.membershipStatus === 'HOLD') {
      notifyError('Hội viên đang bảo lưu. Vui lòng huỷ bảo lưu trước khi gia hạn.')
      return
    }

    setSubmitting(true)
    try {
      const data = await apiJson('/api/memberships/renew', jsonRequest({
        customerId: member.id,
        planId,
        paymentMethod,
        notes: notes.trim() || undefined,
        locker: lockerSelected,
      }))
      if (!data.success) {
        notifyError(data.error || 'Không gia hạn được hội viên')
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
      open={!!member}
      onClose={onClose}
      title={member ? `Gia hạn - ${member.fullName}` : 'Gia hạn hội viên'}
      description="Kỳ mới tự nối tiếp nếu hội viên còn hạn"
      footer={
        <Button
          variant="yellow"
          size="lg"
          fullWidth
          disabled={submitting || member?.membershipStatus === 'HOLD'}
          onClick={submit}
        >
          {submitting ? 'Đang gia hạn...' : 'Thu phí & gia hạn'}
        </Button>
      }
    >
      <div className="space-y-4">
        {member && member.membershipStatus !== 'NONE' && (
          <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-950">
            <p className="text-sm font-semibold text-zinc-950 dark:text-white">
              {member.fullName}
            </p>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              {member.membershipStatus === 'HOLD'
                ? 'Hội viên đang bảo lưu — huỷ bảo lưu trước khi gia hạn'
                : member.membershipStatus === 'ACTIVE' && member.currentMembership
                  ? `Kỳ mới bắt đầu sau ${formatDay(member.currentMembership.expiresAt)}`
                  : 'Kỳ mới bắt đầu từ ngày đóng phí'}
            </p>
          </div>
        )}
        <div className="space-y-3">
          <div>
            <Label htmlFor="renew-plan" required>Gói hội viên</Label>
            <Select
              id="renew-plan"
              value={planId}
              onChange={(event) => setPlanId(event.target.value)}
            >
              {plans.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.name} - {money(plan.price)}
                </option>
              ))}
            </Select>
          </div>

          {durationMonths > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-text-secondary">
                Dịch vụ thêm (tuỳ chọn)
              </p>
              <label
                className={`flex items-start gap-2 rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-sm dark:border-zinc-800 dark:bg-zinc-950 ${
                  lockerConfigured ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'
                }`}
              >
                <input
                  type="checkbox"
                  className="mt-0.5 accent-info"
                  checked={lockerSelected}
                  disabled={!lockerConfigured}
                  onChange={(event) => setLocker(event.target.checked)}
                />
                <span>
                  <span className="font-medium text-zinc-950 dark:text-white">
                    Thuê locker (1 tủ)
                    {lockerConfigured ? ` — ${money(durationMonths * lockerFeePerMonth)}` : ''}
                  </span>
                  <span className="mt-0.5 block text-xs text-zinc-500 dark:text-zinc-400">
                    {lockerConfigured
                      ? `${durationMonths} tháng × ${money(lockerFeePerMonth)}/tháng · hết kỳ tự trả tủ`
                      : 'Chưa cấu hình phí locker trong Cài đặt'}
                  </span>
                  {lockerConfigured && member?.membershipStatus === 'ACTIVE' && member.currentMembership?.hasLocker ? (
                    <span className="mt-0.5 block text-xs text-zinc-500 dark:text-zinc-400">
                      Hội viên đang giữ locker — bỏ chọn nếu không thuê tiếp.
                    </span>
                  ) : null}
                </span>
              </label>
            </div>
          )}

          <PaymentMethodPicker
            key={`${planId}-${lockerSelected ? 'locker' : 'no'}`}
            id="renew-payment"
            label="Phương thức thanh toán"
            amount={totalAmount}
            method={paymentMethod}
            onMethodChange={setPaymentMethod}
          />

          <div>
            <Label htmlFor="renew-notes">Ghi chú</Label>
            <Textarea
              id="renew-notes"
              rows={3}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>

          <div className="space-y-1 rounded-xl border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-950">
            <div className="flex justify-between text-xs text-zinc-500 dark:text-zinc-400">
              <span>Phí hội viên</span>
              <span>{money(selectedPlan?.price)}</span>
            </div>
            {lockerFee > 0 && (
              <div className="flex justify-between text-xs text-zinc-500 dark:text-zinc-400">
                <span>Dịch vụ Locker</span>
                <span>{money(lockerFee)}</span>
              </div>
            )}
            <div className="flex justify-between text-sm">
              <span className="text-zinc-500 dark:text-zinc-400">Tổng thu</span>
              <span className="font-semibold text-zinc-950 dark:text-white">
                {money(totalAmount)}
              </span>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  )
}
