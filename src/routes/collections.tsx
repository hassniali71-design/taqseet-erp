import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { AppSidebar } from "@/components/AppSidebar";
import { MoreRows } from "@/components/ui/MoreRows";
import { useRowWindow } from "@/hooks/use-row-window";
import { DateInput } from "@/components/ui/DateInput";
import { SearchBox } from "@/components/ui/SearchBox";
import { getDaysOverdue, getEffectiveInstallmentStatus, subscribeData } from "@/lib/data-store";
import {
  dateInputToTimestamp,
  useCollectPayment,
  useCurrentTenantSettings,
  useCustomers,
  useInstallmentContracts,
  useInstallments,
} from "@/lib/supabase-queries";
import { getAccessToken } from "@/lib/supabase-client";
import { matchesSearch } from "@/lib/text-filter";
import { pendingCollectedFor, useOutbox } from "@/lib/outbox";
import { sendTenantReminderSweepServer } from "@/lib/twilio-server";
import { useRequireSession } from "@/hooks/use-session";
import { useRememberedScroll, useRememberedState } from "@/hooks/use-remembered-state";
import { useErrorSound } from "@/hooks/use-error-sound";
import { playSound } from "@/lib/sounds";
import type { Installment, InstallmentStatus } from "@/types";

export const Route = createFileRoute("/collections")({
  component: CollectionsWorkbenchPage,
});

const STATUS_LABEL: Record<InstallmentStatus, string> = {
  scheduled: "قادم",
  due: "مستحق اليوم",
  partially_paid: "مدفوع جزئيًا",
  paid: "مدفوع",
  overdue: "متأخر",
  waived: "معفى",
  rescheduled: "أُعيدت جدولته",
};

const STATUS_CLASS: Record<InstallmentStatus, string> = {
  scheduled: "bg-muted text-muted-foreground",
  due: "bg-warning/15 text-warning",
  partially_paid: "bg-warning/15 text-warning",
  paid: "bg-success/15 text-success",
  overdue: "bg-destructive/15 text-destructive",
  waived: "bg-muted text-muted-foreground",
  rescheduled: "bg-muted text-muted-foreground",
};

type Row = {
  contractId: string;
  contractNumber: string;
  customerId: string;
  customerName: string;
  customerCode: string;
  outstanding: number;
  nextDue: Installment;
  effectiveStatus: InstallmentStatus;
  daysOverdue: number;
};

function CollectionsWorkbenchPage() {
  const session = useRequireSession();
  const [, forceRerender] = useState(0);
  // بند 99 — الفلتر والبحث بيفضلوا لما يروح صفحة ويرجع.
  const [filter, setFilter] = useRememberedState<"all" | "due" | "overdue">(
    "collections:filter",
    "all",
  );
  const [search, setSearch] = useRememberedState("collections:q", "");
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => subscribeData(() => forceRerender((n) => n + 1)), []);

  const { data: settingsData } = useCurrentTenantSettings(session?.tenant_id);
  const { data: allContracts = [] } = useInstallmentContracts(session?.tenant_id);
  const { data: allInstallments = [] } = useInstallments(session?.tenant_id);
  const { data: allCustomers = [] } = useCustomers(session?.tenant_id);
  const collectPaymentMutation = useCollectPayment(session?.tenant_id);
  const outbox = useOutbox(session?.tenant_id);
  useErrorSound(error);
  // مفتاح لكل عقد لعملية التحصيل الجارية — نفس منطق صفحة العقد (بند 78).
  const collectKeys = useRef(new Map<string, string>());
  const sweepMutation = useMutation({
    mutationFn: async (tenantId: string) =>
      sendTenantReminderSweepServer({ data: { tenantId, accessToken: await getAccessToken() } }),
    onSuccess: (r) => {
      setError(null);
      setSuccessMessage(
        r.sent > 0
          ? `تم إرسال ${r.sent} تذكير (${r.skipped} مُرسَل مسبقًا اليوم، ${r.failed} فشل)`
          : `مفيش تذكيرات جديدة تُرسَل دلوقتي (${r.skipped} مُرسَل مسبقًا اليوم)`,
      );
      setTimeout(() => setSuccessMessage(null), 5000);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذّر إرسال التذكيرات"),
  });

  const graceDays = settingsData?.grace_period_days ?? 3;

  // بند 98 — الحسبة دي كانت بتتعمل مع كل حرف في البحث وكل رقم في خانة المبلغ: لكل عقد بتلف على
  // كل أقساط المحل وكل العملاء. دلوقتي بتتعمل مرة واحدة لما البيانات نفسها تتغيّر، والأقساط بتتجمّع
  // بالعقد في لفة واحدة. نفس الشروط ونفس الترتيب ونفس الأرقام بالحرف.
  const rows = useMemo(() => {
    const byContract = new Map<string, Installment[]>();
    for (const i of allInstallments) {
      if (i.status === "waived" || i.status === "rescheduled") continue;
      const list = byContract.get(i.contract_id);
      if (list) list.push(i);
      else byContract.set(i.contract_id, [i]);
    }
    const codeById = new Map<string, string>();
    for (const c of allCustomers) if (!codeById.has(c.id)) codeById.set(c.id, c.code);

    const out: Row[] = [];
    for (const contract of allContracts) {
      if (contract.status === "settled" || contract.status === "settled_early") continue;
      const installments = (byContract.get(contract.id) ?? [])
        .slice()
        .sort((a, b) => a.seq - b.seq);
      const outstanding =
        Math.round(
          installments.reduce((sum, i) => sum + Math.max(0, i.amount - i.paid_amount), 0) * 100,
        ) / 100;
      if (outstanding <= 0) continue;
      const nextDue = installments.find((i) => i.paid_amount < i.amount);
      if (!nextDue) continue;
      const effectiveStatus = getEffectiveInstallmentStatus(nextDue, graceDays);
      out.push({
        contractId: contract.id,
        contractNumber: contract.contract_number,
        customerId: contract.customer_id,
        customerName: contract.customer_name,
        customerCode: codeById.get(contract.customer_id) ?? "",
        outstanding,
        nextDue,
        effectiveStatus,
        daysOverdue: getDaysOverdue(nextDue),
      });
    }
    out.sort((a, b) => b.daysOverdue - a.daysOverdue);
    return out;
  }, [allContracts, allInstallments, allCustomers, graceDays]);

  const filteredRows = useMemo(
    () =>
      rows
        .filter((r) => {
          if (filter === "due") return r.effectiveStatus === "due";
          if (filter === "overdue") return r.effectiveStatus === "overdue";
          return true;
        })
        .filter((r) => matchesSearch(search, r.customerName, r.customerCode)),
    [rows, filter, search],
  );

  const tableScroll = useRememberedScroll("collections", filteredRows.length);
  // بند 100 — كل صف فيه خانة مبلغ وتاريخ وزرار؛ بنرسم اللي ظاهر والباقي مع النزول.
  const { visible: shownRows, more } = useRowWindow(filteredRows, "collections");

  const dueCount = useMemo(() => rows.filter((r) => r.effectiveStatus === "due").length, [rows]);
  const overdueCount = useMemo(
    () => rows.filter((r) => r.effectiveStatus === "overdue").length,
    [rows],
  );

  // أحدث قيم بتستخدمها دالة التحصيل — عشان الدالة نفسها تفضل ثابتة وصفوف الجدول متترسمش من الأول.
  const latest = useRef({ outbox, collectPaymentMutation, actorUserId: session?.user_id ?? null });
  latest.current = { outbox, collectPaymentMutation, actorUserId: session?.user_id ?? null };

  const handleAmountEdited = useCallback((contractId: string) => {
    collectKeys.current.delete(contractId);
  }, []);

  const handleCollect = useCallback(
    (row: Row, raw: string, collectDate: string, onDone: () => void) => {
      const { outbox, collectPaymentMutation, actorUserId } = latest.current;
      // ضد الضغط المتكرر: إيصال واحد لكل ضغطة لحد ما الحفظ يخلص (بند 71).
      if (collectPaymentMutation.isPending || !actorUserId) return;
      setError(null);
      const { contractId, contractNumber, customerName } = row;
      // التحصيلات اللي لسه مستنية النت على نفس العقد بتتطرح (بند 80).
      const outstanding =
        Math.round((row.outstanding - pendingCollectedFor(outbox, contractId)) * 100) / 100;
      const amount = Number(raw);
      if (!raw || amount <= 0) {
        setError("أدخل مبلغ صحيح للتحصيل");
        return;
      }
      if (amount > outstanding) {
        setError(`المبلغ أكبر من المتبقي على العقد (${outstanding} ج.م)`);
        return;
      }
      const key = collectKeys.current.get(contractId) ?? crypto.randomUUID();
      collectKeys.current.set(contractId, key);
      collectPaymentMutation.mutate(
        {
          contractId,
          amount,
          actorUserId,
          idempotencyKey: key,
          contractNumber,
          customerName,
          ...(collectDate && { createdAt: dateInputToTimestamp(collectDate) }),
        },
        {
          onSuccess: (result) => {
            playSound(result.queued ? "done" : "success");
            collectKeys.current.delete(contractId);
            onDone();
            // A page-level message (not a per-row indicator) — a fully-collected overdue/due
            // contract moves out of the current filter tab immediately, which would unmount a
            // per-row "✓" before the user ever sees it.
            setSuccessMessage(
              result.queued
                ? `اتحفظ تحصيل ${amount.toLocaleString("ar-EG")} ج.م لعقد ${contractNumber} على الجهاز — هيتبعت لوحده أول ما النت يرجع`
                : `تم تحصيل ${amount.toLocaleString("ar-EG")} ج.م لعقد ${contractNumber} — إيصال ${result.payment.receipt_number}`,
            );
            setTimeout(() => setSuccessMessage(null), 4000);
          },
          onError: (e) => setError(e instanceof Error ? e.message : "حدث خطأ"),
        },
      );
    },
    [],
  );

  if (!session) return null;
  const notificationsEnabled = Boolean(
    settingsData?.sms_notifications_enabled || settingsData?.whatsapp_notifications_enabled,
  );

  return (
    <div className="flex min-h-screen bg-background">
      <AppSidebar session={session} />
      <main className="flex-1 mx-auto max-w-5xl px-4 py-8">
        <h1 className="text-2xl font-bold text-foreground">مركز التحصيل</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          التوزيع الافتراضي على أقدم قسط مستحق أولًا. إيصال التحصيل مرقّم تلقائيًا ولا يمكن تعديله
          أو حذفه.
        </p>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            <FilterButton active={filter === "all"} onClick={() => setFilter("all")}>
              الكل ({rows.length})
            </FilterButton>
            <FilterButton active={filter === "due"} onClick={() => setFilter("due")}>
              مستحق اليوم ({dueCount})
            </FilterButton>
            <FilterButton active={filter === "overdue"} onClick={() => setFilter("overdue")}>
              متأخر ({overdueCount})
            </FilterButton>
          </div>
          <button
            onClick={() => sweepMutation.mutate(session.tenant_id)}
            disabled={!notificationsEnabled || sweepMutation.isPending}
            title={
              notificationsEnabled
                ? "يبعت تذكير SMS/واتساب لكل قسط مستحق قريب أو متأخر، ما عدا اللي اتبعتله تذكير النهاردة بالفعل"
                : "فعّل SMS أو واتساب من الإعدادات الأول"
            }
            className="rounded-md border border-input px-3 py-1.5 text-sm font-medium text-foreground hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            {sweepMutation.isPending ? "جارٍ الإرسال..." : "إرسال تذكيرات اليوم"}
          </button>
        </div>

        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder="بحث باسم العميل أو كوده..."
          className="mt-3"
        />

        {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
        {successMessage && <p className="mt-3 text-sm text-success">{successMessage} ✓</p>}

        <div
          ref={tableScroll}
          className="mt-4 max-h-[26rem] overflow-y-auto overflow-x-auto rounded-xl border border-border bg-card"
        >
          <table className="w-full text-right text-sm">
            <thead className="sticky top-0 z-10 border-b border-border bg-card text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">العقد</th>
                <th className="px-4 py-3 font-medium">العميل</th>
                <th className="px-4 py-3 font-medium">القسط القادم</th>
                <th className="px-4 py-3 font-medium">الحالة</th>
                <th className="px-4 py-3 font-medium">أيام التأخير</th>
                <th className="px-4 py-3 font-medium">إجمالي المتبقي</th>
                <th className="px-4 py-3 font-medium">تحصيل</th>
              </tr>
            </thead>
            <tbody>
              {shownRows.map((row) => (
                <CollectionRow
                  key={row.contractId}
                  row={row}
                  pendingAmount={pendingCollectedFor(outbox, row.contractId)}
                  isPending={collectPaymentMutation.isPending}
                  onAmountEdited={handleAmountEdited}
                  onCollect={handleCollect}
                />
              ))}
              <MoreRows more={more} colSpan={7} />
              {filteredRows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-muted-foreground">
                    لا يوجد أقساط مطابقة لهذا الفلتر.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </main>
    </div>
  );
}

function FilterButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
        active
          ? "bg-primary text-primary-foreground"
          : "border border-input text-foreground hover:bg-accent"
      }`}
    >
      {children}
    </button>
  );
}

/** بند 98 — صف واحد في جدول التحصيل. خانة المبلغ والتاريخ جوه الصف نفسه، فالكتابة فيها مبترسمش
 * باقي الجدول، والبحث مبيرسمش غير الصفوف اللي اتغيّرت. نفس الشكل ونفس الخانات بالحرف. */
const CollectionRow = memo(function CollectionRow({
  row,
  pendingAmount,
  isPending,
  onAmountEdited,
  onCollect,
}: {
  row: Row;
  pendingAmount: number;
  isPending: boolean;
  onAmountEdited: (contractId: string) => void;
  onCollect: (row: Row, amount: string, collectDate: string, onDone: () => void) => void;
}) {
  const [amount, setAmount] = useState("");
  const [collectDate, setCollectDate] = useState("");

  return (
    <tr className="border-b border-border last:border-0">
      <td className="px-4 py-3 font-medium text-foreground">
        <Link
          to="/contracts/$id"
          params={{ id: row.contractId }}
          className="text-primary hover:underline"
          dir="ltr"
        >
          {row.contractNumber}
        </Link>
      </td>
      <td className="px-4 py-3 text-muted-foreground">{row.customerName}</td>
      <td className="px-4 py-3 text-muted-foreground" dir="ltr">
        {row.nextDue.amount.toLocaleString("ar-EG")} ج.م —{" "}
        {new Date(row.nextDue.due_date).toLocaleDateString("ar-EG")}
      </td>
      <td className="px-4 py-3">
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_CLASS[row.effectiveStatus]}`}
        >
          {STATUS_LABEL[row.effectiveStatus]}
        </span>
      </td>
      <td className="px-4 py-3 text-muted-foreground" dir="ltr">
        {row.effectiveStatus === "overdue" ? row.daysOverdue : "—"}
      </td>
      <td className="px-4 py-3 font-medium text-foreground" dir="ltr">
        {row.outstanding.toLocaleString("ar-EG")} ج.م
        {pendingAmount > 0 && (
          <span className="block text-xs font-normal text-warning">
            منه {pendingAmount.toLocaleString("ar-EG")} ج.م مستني النت
          </span>
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-3">
        <div className="flex items-center gap-2">
          <input
            type="number"
            min="0"
            max={row.outstanding}
            placeholder="المبلغ"
            value={amount}
            onChange={(e) => {
              onAmountEdited(row.contractId);
              setAmount(e.target.value);
            }}
            className="form-input w-24"
            dir="ltr"
          />
          <DateInput
            title="تاريخ التحصيل (سيبه فاضي لو دلوقتي)"
            value={collectDate}
            onChange={setCollectDate}
            className="w-44"
          />
          <button
            onClick={() =>
              onCollect(row, amount, collectDate, () => {
                setAmount("");
                setCollectDate("");
              })
            }
            disabled={isPending}
            className="rounded-md border border-input px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-50"
          >
            {isPending ? "..." : "تحصيل"}
          </button>
        </div>
      </td>
    </tr>
  );
});
