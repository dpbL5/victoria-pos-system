"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { mutate as clearSWRCache } from "swr";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRightLeft,
  Banknote,
  BarChart3,
  BowArrow,
  CalendarClock,
  ChevronDown,
  Clock,
  GraduationCap,
  Lock,
  LogOut,
  Monitor,
  Moon,
  Package,
  Save,
  School,
  Settings,
  ShieldCheck,
  ShieldUser,
  Sun,
  Tag,
  Ticket,
  UserCog,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { NoticeCard } from "@/components/ui/notice-card";
import { AppSkeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { useApi } from "@/hooks/use-api";
import { apiJson } from "@/lib/api";
import { hasAccess, moduleAccessible } from "@/lib/shared/permissions";
import { formatVND } from "@/lib/shared/utils";
import { formatClock } from "@/features/pos/format";
import type { Shift, UserSession } from "@/features/pos/types";
import { CalendarConnection } from "@/features/students/calendar-connection";
import { useTheme, type Theme } from "@/hooks/use-theme";
import { PAGE_TITLE_CLASS } from '@/components/ui/page-title'

interface ThemeOption {
  value: Theme;
  label: string;
  Icon: LucideIcon;
}

const themeOptions: ThemeOption[] = [
  { value: "light", label: "Sáng", Icon: Sun },
  { value: "dark", label: "Tối", Icon: Moon },
  { value: "system", label: "Hệ thống", Icon: Monitor },
];

interface SettingRow {
  key: string;
  value: string;
  label: string | null;
}

interface SystemSettingDef {
  key: string;
  label: string;
  unit: string;
  step: number;
  format: "money" | "count";
}

const SYSTEM_SETTINGS: SystemSettingDef[] = [
  { key: "PARKING_FEE_UNIT_PRICE", label: "Phí gửi xe", unit: "đ/xe", step: 1000, format: "money" },
  { key: "LOCKER_FEE_PER_MONTH", label: "Phí locker", unit: "đ/tháng", step: 1000, format: "money" },
  { key: "LOCKER_TOTAL_COUNT", label: "Số locker", unit: "tủ", step: 1, format: "count" },
  { key: "MEMBERSHIP_HOLD_FEE_PER_MONTH", label: "Phí bảo lưu", unit: "đ/tháng", step: 1000, format: "money" },
];

const SETTING_FETCH_OPTIONS = { dedupingInterval: 300_000, revalidateOnFocus: false };

function formatSettingValue(def: SystemSettingDef, raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "Chưa cài đặt";
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return trimmed;
  if (def.format === "money") return `${formatVND(num)}${def.unit.slice(1)}`;
  return `${num.toLocaleString("vi-VN")} ${def.unit}`;
}

export function MoreScreen() {
  const router = useRouter();
  const { success: notifySuccess, error: notifyError } = useToast();
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const { data: userData, isLoading: userLoading } = useApi<UserSession>(
    "/api/auth/me",
    {
      dedupingInterval: 600_000,
      revalidateOnFocus: false,
    },
  );
  const user = userData?.data ?? null;
  const perms = user?.role?.permissions ?? [];
  const roleKey = user?.role?.key;
  // Quyền sửa cài đặt hệ thống (phí gửi xe, locker, bảo lưu...)
  const isAdmin = hasAccess(perms, roleKey, "settings.edit");
  // Trực quầy — giữ trạng thái ca + gọi API ca; user chỉ Đào tạo không gọi
  const isCounterStaff = hasAccess(perms, roleKey, "sessions.view", "sessions.checkin", "shifts.view", "shifts.open", "shifts.join");
  const canLoadShift = isCounterStaff;
  const { data: shiftData, isLoading: shiftLoading } = useApi<Shift | null>(
    canLoadShift ? "/api/shifts?current=true" : null,
    {
      dedupingInterval: 60_000,
      revalidateOnFocus: false,
    },
  );

  const shift = shiftData?.data ?? null;
  const loading = userLoading || shiftLoading;
  const error = !userData?.success ? ((userData?.error as string) ?? "") : "";

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  // Lối tắt khai báo theo nhóm quyền — nhóm không có quyền nào thì ẩn hoàn toàn
  const allShortcuts = [
    { href: "/shifts", label: "Ca làm", Icon: Clock, groups: ["shifts"], requiredPermissions: ["shifts.view"] },
    { href: "/bookings", label: "Đặt Lịch", Icon: CalendarClock, groups: ["bookings"] },
    { href: "/staff", label: "Nhân viên", Icon: UserCog, groups: ["users"] },
    { href: "/customers", label: "Hội viên", Icon: ShieldCheck, groups: ["customers", "memberships"] },
    { href: "/lockers", label: "Locker", Icon: Lock, groups: ["lockers"] },
    { href: "/lessons", label: "Lịch học", Icon: GraduationCap, groups: ["lessons", "classes", "students"] },
    { href: "/pricing", label: "Bảng giá", Icon: Banknote, groups: ["pricing"] },
    { href: "/classes", label: "Lớp học", Icon: School, groups: ["classes", "lessons", "students"] },
    { href: "/students", label: "Học viên", Icon: Users, groups: ["students", "classes", "lessons"] },
    { href: "/promotions", label: "Khuyến mại", Icon: Tag, groups: ["promotions"] },
    { href: "/cashflow", label: "Thu chi", Icon: ArrowRightLeft, groups: ["cashflows"] },
    { href: "/inventory", label: "Kho", Icon: Package, groups: ["products", "stock"] },
    { href: "/tools", label: "Dụng cụ", Icon: BowArrow, groups: ["tools"] },
    { href: "/membership-plans", label: "Gói hội viên", Icon: Ticket, groups: ["memberships"] },
    { href: "/reports", label: "Báo cáo", Icon: BarChart3, groups: ["reports"] },
    { href: "/roles", label: "Vai trò", Icon: ShieldUser, groups: ["roles"] },
  ];

  const shortcutLinks = allShortcuts.filter((item) =>
    item.requiredPermissions
      ? hasAccess(perms, roleKey, ...item.requiredPermissions)
      : item.groups.some((group) => moduleAccessible(perms, group, roleKey)),
  );

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      const data = await apiJson<{ success: boolean; error?: string }>(
        "/api/auth/logout",
        { method: "POST" },
      );
      if (!data.success) {
        notifyError(data.error || "Không đăng xuất được");
        return;
      }
      await clearSWRCache(() => true, undefined, { revalidate: false });
      notifySuccess("Đã đăng xuất");
      router.replace("/login");
    } catch {
      notifyError("Lỗi kết nối máy chủ");
    } finally {
      setLoggingOut(false);
    }
  };

  if (loading) {
    return <AppSkeleton />;
  }

  return (
    <div className="min-h-full bg-zinc-50 px-4 py-4 dark:bg-zinc-950 md:px-6 md:py-6">
      <div className="mx-auto max-w-content space-y-4">
        <header className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className={`hidden md:block ${PAGE_TITLE_CLASS}`}>
              Thêm
            </h1>
          </div>
        </header>

        {error && (
          <NoticeCard
            tone="danger"
            title="Không tải được dữ liệu"
            description={error}
          />
        )}

        <section className="rounded-xl border border-zinc-200 bg-white p-3 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-2xl font-semibold text-zinc-950 dark:text-white">
                {user?.fullName ?? "Tài khoản"}
              </p>
              <p className="mt-1 truncate text-xs text-zinc-500 dark:text-zinc-400">
                {user?.username ?? ""}
                {user?.role ? ` · ${user.role.name}` : " · Chưa phân vai"}
              </p>
            </div>
            <Badge variant={roleKey === "ADMIN" ? "purple" : "default"}>
              {user?.role?.name ?? "Chưa phân vai"}
            </Badge>
          </div>
          {/* Không trực quầy thì không hiện trạng thái ca */}
          {isCounterStaff && (
            <p
              className={`mt-3 text-xs font-medium ${shift ? "text-success" : "text-warning"}`}
            >
              {shift
                ? `Ca đang mở · ${formatClock(shift.openedAt)}`
                : "Chưa mở ca"}
              </p>
          )}
          </section>

        <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <SectionTitle title="Lối tắt" />
          <div className="mt-2 grid grid-cols-4 gap-1 sm:gap-2">
            {(shortcutLinks.map((item, index) => (
              <ShortcutCard key={item.href} index={index} {...item} />
            )))}
          </div>
        </section>

        {isAdmin && (
        <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <SectionTitle title="Google Calendar" />
            <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">
              Kết nối tài khoản Google của bạn để đồng bộ lịch học lên Google
              Calendar.
          </p>
            <div className="mt-3">
              <CalendarConnection />
            </div>
          </section>
        )}

        {isAdmin && <SystemSettingsSection />}

          <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <SectionTitle title="Giao diện" />
          {mounted && (
            <div className="mt-3 grid grid-cols-3 gap-2">
              {themeOptions.map((option) => {
                const active = theme === option.value;
                const { Icon } = option;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setTheme(option.value)}
                    className={`flex min-h-11 items-center justify-center gap-2 rounded-lg border px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-primary ${
                      active
                      ? "border-info-border bg-info-bg text-info"
                        : "border-border-default bg-surface-elevated text-text-secondary hover:bg-surface-tertiary"
                    }`}
                    aria-pressed={active}
                  >
                    <Icon size={16} />
                    <span>{option.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

          <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <Button
            variant="red"
            size="lg"
            fullWidth
            icon={LogOut}
            loading={loggingOut}
            disabled={loggingOut}
            onClick={handleLogout}
          >
            {loggingOut ? "Đang đăng xuất..." : "Đăng xuất"}
          </Button>
        </section>
      </div>
    </div>
  );
}

function SectionTitle({ title }: { title: string }) {
  return (
    <div className="flex items-center gap-2">
      <Settings size={16} className="text-zinc-400" />
      <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">
        {title}
      </h2>
    </div>
  );
}

function ShortcutCard({
  href,
  label,
  Icon,
  index,
}: {
  href: string;
  label: string;
  Icon: LucideIcon;
  index: number;
}) {
  // Ô icon kiểu app icon: nền nhạt + icon đậm. Mọi lối tắt dùng chung MỘT màu —
  // vàng brand (`--color-yellow`). Trên nền sáng icon phải là bước đậm
  // `text-yellow-dark` (#8a6a00, 4.77:1 trên nền tint); ở dark token này chính
  // là #ffd444 nên cùng một class đúng cho cả hai theme.
  return (
    <Link
      href={href}
      style={{ animationDelay: `${index * 35}ms` }}
      className="group animate-card-enter flex flex-col items-center gap-1.5 rounded-2xl px-1 py-2 text-center transition-transform active:scale-[0.94]"
    >
      <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-yellow-bg text-yellow-dark transition-colors group-hover:bg-yellow-border">
        <Icon size={24} strokeWidth={1.85} aria-hidden />
      </span>
      <span className="text-xs font-medium leading-tight text-text-secondary">
        {label}
      </span>
    </Link>
  );
}

function SystemSettingsSection() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const parking = useApi<SettingRow>(
    "/api/settings?key=PARKING_FEE_UNIT_PRICE",
    SETTING_FETCH_OPTIONS
  );
  const lockerFee = useApi<SettingRow>(
    "/api/settings?key=LOCKER_FEE_PER_MONTH",
    SETTING_FETCH_OPTIONS
  );
  const lockerCount = useApi<SettingRow>(
    "/api/settings?key=LOCKER_TOTAL_COUNT",
    SETTING_FETCH_OPTIONS
  );
  const holdFee = useApi<SettingRow>(
    "/api/settings?key=MEMBERSHIP_HOLD_FEE_PER_MONTH",
    SETTING_FETCH_OPTIONS
  );

  const items = [
    { def: SYSTEM_SETTINGS[0], state: parking },
    { def: SYSTEM_SETTINGS[1], state: lockerFee },
    { def: SYSTEM_SETTINGS[2], state: lockerCount },
    { def: SYSTEM_SETTINGS[3], state: holdFee },
  ];

  return (
    <section className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <button
        type="button"
        onClick={() => setSettingsOpen((open) => !open)}
        aria-expanded={settingsOpen}
        aria-controls="system-settings"
        title={settingsOpen ? "Thu gọn cấu hình hệ thống" : "Mở rộng cấu hình hệ thống"}
        className="flex min-h-11 w-full items-center justify-between gap-2 px-4 py-2.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
      >
        <span className="flex min-w-0 items-center gap-2">
          <Settings size={16} className="shrink-0 text-zinc-400" aria-hidden />
          <span className="text-sm font-semibold text-zinc-950 dark:text-white">
            Cấu hình hệ thống
          </span>
        </span>
        <ChevronDown
          size={16}
          aria-hidden
          className={`shrink-0 text-text-tertiary transition-transform duration-200 ${
            settingsOpen ? "rotate-180" : ""
          }`}
        />
      </button>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 px-4 pb-3 text-xs">
        {items.map(({ def, state }) => {
          const loaded = state.data !== undefined;
          const raw = state.data?.success ? (state.data.data?.value ?? "") : "";
          const isSet = loaded && raw.trim() !== "";
          const display = loaded ? formatSettingValue(def, raw) : "Đang tải...";
          return (
            <div
              key={def.key}
              className="flex min-w-0 items-baseline justify-between gap-2"
            >
              <dt className="shrink-0 text-text-tertiary">{def.label}</dt>
              <dd
                className={`min-w-0 break-words text-right tabular-nums ${
                  isSet ? "font-medium text-text-primary" : "text-text-tertiary"
                }`}
              >
                {display}
              </dd>
            </div>
          );
        })}
      </dl>
      {/* Grid-rows 0fr→1fr để đóng/mở mượt, giữ nội dung trong DOM.
          `inert` khi đóng để input/nút bên trong không nhận focus bàn phím. */}
      <div
        id="system-settings"
        className="grid transition-[grid-template-rows,opacity] duration-200 ease-out"
        style={{
          gridTemplateRows: settingsOpen ? "1fr" : "0fr",
          opacity: settingsOpen ? 1 : 0,
        }}
        aria-hidden={!settingsOpen}
        inert={!settingsOpen}
      >
        <div className="overflow-hidden">
          <div className="grid grid-cols-1 gap-x-6 gap-y-1 border-t border-zinc-200 px-4 py-2 dark:border-zinc-800 sm:grid-cols-2">
            {items.map(({ def, state }) => (
              <AdminNumberSetting
                key={def.key}
                settingKey={def.key}
                label={def.label}
                unit={def.unit}
                step={def.step}
                currentValue={state.data?.success ? (state.data.data?.value ?? "") : ""}
                currentLoaded={state.data !== undefined}
                onSaved={() => state.mutate()}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function AdminNumberSetting({
  settingKey,
  label,
  unit,
  step = 1000,
  currentValue,
  currentLoaded,
  onSaved,
}: {
  settingKey: string;
  label: string;
  unit: string;
  step?: number;
  currentValue: string;
  currentLoaded: boolean;
  onSaved: () => Promise<unknown>;
}) {
  const { success: notifySuccess, error: notifyError } = useToast();
  const [value, setValue] = useState("");
  const [initialized, setInitialized] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!initialized && currentLoaded) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setValue(currentValue);
      setInitialized(true);
    }
  }, [initialized, currentLoaded, currentValue]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const result = await apiJson<{ key: string; value: string }>("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: settingKey, value, label }),
      });
      if (!result.success) {
        notifyError(result.error || `Không lưu được ${label}`);
        return;
      }
      await onSaved();
      notifySuccess(`Đã cập nhật ${label}`);
    } catch {
      notifyError("Lỗi kết nối máy chủ");
    } finally {
      setSaving(false);
    }
  };

  const id = `setting-${settingKey}`;
  return (
    <div className="flex min-h-11 items-center gap-2">
      <Label htmlFor={id} className="min-w-0 flex-1">
        {label}
      </Label>
      <div className="w-24 shrink-0 sm:w-28">
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          min={0}
          step={step}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="Chưa cài đặt"
          className="text-right tabular-nums placeholder:text-xs"
        />
      </div>
      <span className="w-14 shrink-0 text-xs text-text-tertiary">{unit}</span>
      <Button
        variant="contrast"
        size="sm"
        icon={Save}
        loading={saving}
        disabled={saving || Number(value) < 0}
        onClick={handleSave}
        className="h-11 w-11 shrink-0"
        aria-label={`Lưu ${label}`}
        title={`Lưu ${label}`}
      />
    </div>
  );
}
