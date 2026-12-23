"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Minus, Plus, ShieldCheck, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { apiJson, jsonRequest } from "@/lib/api";
import { formatDay } from "./format";
import { CustomerSearch } from "./customer-search";
import type { Customer, Membership, SessionRow } from "./types";

type CheckInMode = "WALK_IN" | "MEMBER";

interface MemberSearchResult extends Customer {
  membershipStatus?: "ACTIVE" | "HOLD" | "EXPIRED" | "NONE";
  currentMembership?: Membership | null;
  latestMembership?: Membership | null;
}

function activeHoldResumeAt(membership: Membership | null | undefined): string | null {
  const hold = membership?.hold;
  if (!hold || hold.cancelledAt) return null;
  const now = Date.now();
  if (new Date(hold.startedAt).getTime() > now || new Date(hold.resumeAt).getTime() <= now) {
    return null;
  }
  return hold.resumeAt;
}

const MAX_PLAYERS = 50;

export function CheckInDialog({
  open,
  initialMode,
  shiftReady,
  shiftOpenedAt,
  submitting,
  setSubmitting,
  onClose,
  onDone,
}: {
  open: boolean;
  initialMode: CheckInMode;
  shiftReady: boolean;
  /** Giờ mở ca (ISO) — chặn check-in trước giờ mở ca */
  shiftOpenedAt?: string | null;
  submitting: boolean;
  setSubmitting: (value: boolean) => void;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const router = useRouter();
  const { success: notifySuccess, error: notifyError } = useToast();
  const [mode, setMode] = useState<CheckInMode>("WALK_IN");
  const [walkInName, setWalkInName] = useState("");
  const [walkInPhone, setWalkInPhone] = useState("");
  const [playerCountInput, setPlayerCountInput] = useState("1");
  const [memberSearch, setMemberSearch] = useState("");
  const [selectedMember, setSelectedMember] = useState<Customer | null>(null);
  const [currentMembership, setCurrentMembership] = useState<Membership | null>(
    null,
  );
  const [membershipActive, setMembershipActive] = useState(false);
  const [checkInStartTime, setCheckInStartTime] = useState("");
  const [defaultStartTime, setDefaultStartTime] = useState("");
  const [holdResumeAt, setHoldResumeAt] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    setMode(initialMode);
    setWalkInName("");
    setWalkInPhone("");
    setPlayerCountInput("1");
    setMemberSearch("");
    setSelectedMember(null);
    setCurrentMembership(null);
    setMembershipActive(false);
    setHoldResumeAt(null);
    // ── Khởi tạo giờ check-in mặc định = giờ hiện tại (HH:MM) ──
    const now = new Date();
    const nowHHMM = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    setDefaultStartTime(nowHHMM);
    setCheckInStartTime(nowHHMM);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [open, initialMode]);

  const loadMembership = async (customer: MemberSearchResult) => {
    setSelectedMember(customer);
    setMemberSearch(customer.fullName);
    // Kết quả tìm kiếm đã kèm membershipStatus/currentMembership (includeMembershipStatus)
    if (customer.membershipStatus !== undefined) {
      // Hiển thị ngày hết hạn xa nhất (đã cộng dồn khi gia hạn sớm)
      setCurrentMembership(customer.latestMembership ?? customer.currentMembership ?? null);
      setMembershipActive(customer.membershipStatus === "ACTIVE");
      setHoldResumeAt(
        customer.membershipStatus === "HOLD"
          ? activeHoldResumeAt(customer.currentMembership)
          : null,
      );
      return;
    }
    try {
      const data = await apiJson<Membership[]>(
        `/api/memberships?customerId=${customer.id}`,
      );
      if (!data.success) {
        notifyError(data.error || "Không tải được trạng thái hội viên");
        return;
      }
      setCurrentMembership((data.current as Membership) ?? null);
      setMembershipActive(!!data.current);
      const heldMembership = (data.data ?? []).find((m) => activeHoldResumeAt(m) !== null);
      setHoldResumeAt(activeHoldResumeAt(heldMembership));
    } catch {
      notifyError("Lỗi kết nối máy chủ");
    }
  };

  const parsedPlayerCount = Math.min(
    MAX_PLAYERS,
    Math.max(1, Number.parseInt(playerCountInput, 10) || 1),
  );

  const createSession = async (customerId?: string) => {
    const body: Record<string, unknown> = { customerId };
    // Chỉ gửi startTime khi nhân viên chủ động đổi giờ khác mặc định.
    // Mặc định: server lấy giờ hiện tại → phiên luôn bắt đầu sau khi đăng ký/gia hạn xong.
    if (checkInStartTime && checkInStartTime !== defaultStartTime) {
      const [h, m] = checkInStartTime.split(":").map(Number);
      const start = new Date();
      start.setHours(h, m, 0, 0);
      body.startTime = start.toISOString();
    }
    if (mode === "WALK_IN") {
      // Khách vãng lai: gửi thẳng tên + SĐT (optional) lên phiên — không tạo Customer trong DB
      body.customerName = walkInName.trim();
      if (walkInPhone.trim()) {
        body.customerPhone = walkInPhone.trim();
      }
      // Bảng giá không chọn lúc check-in — để trống, chọn khi thu tiền
      if (parsedPlayerCount > 1) {
        body.playerCount = parsedPlayerCount;
      }
    }
    const data = await apiJson<SessionRow>("/api/sessions", jsonRequest(body));
    if (!data.success) {
      notifyError(data.error || "Không check-in được");
      return false;
    }
    return true;
  };

  const handleConfirm = async () => {
    if (!shiftReady) {
      notifyError("Cần mở ca trước khi check-in");
      return;
    }

    // ── Validate giờ check-in (client-side) ──
    if (checkInStartTime && checkInStartTime !== defaultStartTime) {
      const [h, m] = checkInStartTime.split(":").map(Number);
      const chosen = new Date();
      chosen.setHours(h, m, 0, 0);

      const now = new Date();
      const maxStart = new Date(now.getTime() + 5 * 60 * 60 * 1000);

      if (shiftOpenedAt && chosen < new Date(shiftOpenedAt)) {
        notifyError("Giờ check-in không được trước giờ mở ca");
        return;
      }
      if (chosen > maxStart) {
        notifyError(
          "Giờ check-in không được vượt quá 5 tiếng sau thời điểm hiện tại",
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      let ok = false;

      if (mode === "WALK_IN") {
        if (!walkInName.trim()) {
          notifyError("Nhập tên khách vãng lai");
          return;
        }
        const phone = walkInPhone.trim();
        if (phone && (phone.length < 9 || phone.length > 11)) {
          notifyError("SĐT không hợp lệ (9-11 chữ số)");
          return;
        }
        // Khách vãng lai: không tạo Customer — tên được lưu ngay trên phiên
        ok = await createSession();
      } else if (selectedMember && !membershipActive && holdResumeAt) {
        // Hội viên đang bảo lưu → cần huỷ bảo lưu trước khi check-in
        notifyError(
          "Hội viên đang bảo lưu. Vui lòng huỷ bảo lưu trước khi check-in.",
        );
        onClose();
        router.push(`/customers/${selectedMember.id}`);
        return;
      } else if (selectedMember && !membershipActive) {
        // Hội viên hết hạn → chuyển sang tab Hội viên để gia hạn, không check-in tại đây
        notifyError(
          "Hội viên hết hạn. Vào tab Hội viên để gia hạn trước khi check-in.",
        );
        onClose();
        router.push("/customers");
        return;
      } else if (selectedMember) {
        ok = await createSession(selectedMember.id);
      } else {
        notifyError("Chọn hội viên để check-in");
        return;
      }

      if (ok) {
        notifySuccess("Check-in thành công");
        await onDone();
      }
    } catch {
      notifyError("Lỗi kết nối máy chủ");
    } finally {
      setSubmitting(false);
    }
  };

  const memberNeedsRenewal =
    mode === "MEMBER" && !!selectedMember && !membershipActive && !holdResumeAt;
  const memberOnHold =
    mode === "MEMBER" && !!selectedMember && !membershipActive && !!holdResumeAt;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Check-in"
        description={
          mode === "WALK_IN"
          ? "Khách vãng lai tính tiền theo giờ"
          : "Hội viên cần còn hạn trước khi chơi"
      }
      footer={
        <Button
          variant="contrast"
          size="lg"
          fullWidth
          disabled={submitting || !shiftReady}
          onClick={handleConfirm}
        >
        {submitting ? "Đang xử lý..." : "Check-in"}
        </Button>
  }
      size="lg"
        className="h-[65dvh]"
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
                <Button
                  variant={mode === "WALK_IN" ? "blue" : "white"}
      size="lg"
                  fullWidth
      icon={Users}
      aria-pressed={mode === "WALK_IN"}
      onClick={() => setMode("WALK_IN")}
          >
          Vãng lai
                </Button>
                <Button
                  variant={mode === "MEMBER" ? "yellow" : "white"}
      size="lg"
                  fullWidth
                  icon={ShieldCheck}
                  aria-pressed={mode === "MEMBER"}
                  onClick={() => setMode("MEMBER")}
                >
                Hội viên
                </Button>
              </div>

            <div className="mt-3">
          <Label htmlFor="check-in-start-time">Giờ check-in</Label>
          <Input
            id="check-in-start-time"
            type="time"
            value={checkInStartTime}
            onChange={(e) => setCheckInStartTime(e.target.value)}
          />
          {/* <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Mặc định là giờ hiện tại. Sửa nếu cần lùi hoặc tiến giờ check-in.
          </p> */}
        </div>

        {mode === "WALK_IN" ? (
          <div>
        <Label htmlFor="walk-in-name" required>
          Tên khách
      </Label>
            <Input
              id="walk-in-name"
              value={walkInName}
              onChange={(event) => setWalkInName(event.target.value)}
              placeholder="Nhập tên khách"
            />
        <div className="mt-3">
              <Label htmlFor="walk-in-phone">Số điện thoại</Label>
              <Input
                id="walk-in-phone"
                type="tel"
                  inputMode="numeric"
                value={walkInPhone}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === "" || /^\d+$/.test(value)) {
                    setWalkInPhone(value.slice(0, 11));
                  }
                }}
                placeholder="Không bắt buộc"
              />
            </div>
            <div className="mt-3">
              <Label htmlFor="player-count">Số người chơi</Label>
              <div className="flex items-center gap-2">
                <Button
                  variant="white"
                    size="sm"
                    icon={Minus}
                  className="size-9"
                    aria-label="Giảm số người chơi"
                    title="Giảm số người chơi"
                  disabled={parsedPlayerCount <= 1}
                  onClick={() =>
                    setPlayerCountInput((current) => {
                      const currentParsed = Math.min(
                        MAX_PLAYERS,
                        Math.max(1, Number.parseInt(current, 10) || 1),
                      );
                      return String(Math.max(1, currentParsed - 1));
                    })
                  }
                />
                <Input
                  id="player-count"
                  type="text"
                inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={2}
                  value={playerCountInput}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value === "" || /^\d+$/.test(value)) {
                      setPlayerCountInput(value);
                    }
                  }}
                  className="w-20 text-center text-lg font-bold tabular-nums"
            />
                <Button
                  variant="white"
                    size="sm"
                    icon={Plus}
                  className="size-9"
                    aria-label="Tăng số người chơi"
                    title="Tăng số người chơi"
                  disabled={parsedPlayerCount >= MAX_PLAYERS}
                  onClick={() =>
                    setPlayerCountInput((current) => {
                      const currentParsed = Math.min(
                        MAX_PLAYERS,
                        Math.max(1, Number.parseInt(current, 10) || 1),
                      );
                      return String(Math.min(MAX_PLAYERS, currentParsed + 1));
                    })
                  }
            />
          </div>
        </div>
      </div>
        ) : (
          <div className="space-y-3">
            <CustomerSearch<MemberSearchResult>
              value={memberSearch}
              onValueChange={setMemberSearch}
              onSelect={(customer) => void loadMembership(customer)}
              query="type=MEMBER&includeMembershipStatus=true"
              limit={8}
              placeholder="Tên hoặc SĐT hội viên"
              emptyText="Không tìm thấy hội viên"
              renderItem={(customer) => (
                <>
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-zinc-950 dark:text-white">
                      {customer.fullName}
                    </span>
                    <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                      {customer.phone || "Chưa có SĐT"}
                    </span>
                  </span>
                  <Badge
                    variant={
                      customer.membershipStatus === "ACTIVE"
                      ? "success"
                      : customer.membershipStatus === "HOLD"
                      ? "warning"
                      : "warning"
  }
                    size="sm"
                  >
                  {customer.membershipStatus === "ACTIVE"
                  ? "Còn hạn"
                  : customer.membershipStatus === "HOLD"
                  ? "Bảo lưu"
                  : customer.membershipStatus === "EXPIRED"
                  ? "Hết hạn"
                  : "Chưa đóng"}
                  </Badge>
                </>
              )}
            />

            {selectedMember && (
              <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-950">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-zinc-950 dark:text-white">
                      {selectedMember.fullName}
                    </p>
                    <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                      {membershipActive && currentMembership
                        ? `Còn hạn đến ${formatDay(currentMembership.expiresAt)}`
                        : holdResumeAt
                          ? `Đang bảo lưu đến ${formatDay(holdResumeAt)}`
                          : "Hết hạn — cần gia hạn trước khi chơi"}
                    </p>
                  </div>
                <Badge variant={membershipActive ? "success" : "warning"}>
                  {membershipActive ? "Còn hạn" : holdResumeAt ? "Bảo lưu" : "Hết hạn"}
                  </Badge>
                </div>
              </div>
            )}

            {memberNeedsRenewal && (
            <div className="space-y-3 rounded-xl border border-warning-border bg-warning-bg p-3 border-warning-border bg-warning-bg">
                <p className="text-sm text-zinc-700 dark:text-zinc-200">
                  Hội viên hết hạn. Vào tab{" "}
                <span className="font-semibold">Hội viên</span> để gia hạn
                trước khi check-in.
                </p>
                <Button
                  variant="yellow"
                  size="md"
                  fullWidth
                  icon={ShieldCheck}
                  onClick={() => {
                    onClose();
                    router.push("/customers");
                  }}
                >
                  Đến tab Hội viên
                </Button>
              </div>
            )}

            {memberOnHold && (
            <div className="space-y-3 rounded-xl border border-warning-border bg-warning-bg p-3 border-warning-border bg-warning-bg">
                <p className="text-sm text-zinc-700 dark:text-zinc-200">
                  Hội viên đang bảo lưu. Vào hồ sơ hội viên để huỷ bảo lưu
                  trước khi check-in.
                </p>
                <Button
                  variant="yellow"
                  size="md"
                  fullWidth
                  icon={ShieldCheck}
                  onClick={() => {
                    onClose();
                    router.push(`/customers/${selectedMember?.id ?? ""}`);
                  }}
                >
                  Đến hồ sơ hội viên
                </Button>
              </div>
            )}
          </div>
        )}
            </div>
    </Modal>
  );
}
