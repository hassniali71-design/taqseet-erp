import { createFileRoute, Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { usePermissions } from "@/hooks/use-permissions";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { AppSidebar } from "@/components/AppSidebar";
import { MoreRows } from "@/components/ui/MoreRows";
import { useRowWindow } from "@/hooks/use-row-window";
import { CustomerPermanentDelete } from "@/components/CustomerPermanentDelete";
import { DateInput } from "@/components/ui/DateInput";
import { SearchBox } from "@/components/ui/SearchBox";
import { RiskBadge } from "@/components/ui/StatCard";
import {
  computeCustomerExposure,
  computeCustomerRiskAssessment,
  dateInputToTimestamp,
  useCreateCustomer,
  isOfflineNow,
  useCurrentTenantSettings,
  useCustomers,
  useInstallmentContracts,
  useInstallmentPayments,
  useInstallments,
  usePromisesToPay,
  useSales,
  useUpdateCustomer,
} from "@/lib/supabase-queries";
import { matchesSearch } from "@/lib/text-filter";
import { useRequireSession } from "@/hooks/use-session";
import { useRememberedScroll, useRememberedState } from "@/hooks/use-remembered-state";
import type {
  Customer,
  Installment,
  InstallmentContract,
  InstallmentPayment,
  PromiseToPay,
} from "@/types";

export const Route = createFileRoute("/customers")({
  component: CustomersPage,
});

type FormState = {
  name: string;
  phone: string;
  alt_phone: string;
  address: string;
  notes: string;
  ledger_book: string;
  join_date: string;
};

const EMPTY_FORM: FormState = {
  name: "",
  phone: "",
  alt_phone: "",
  address: "",
  notes: "",
  ledger_book: "",
  join_date: "",
};

function CustomersPage() {
  const session = useRequireSession();
  const { canEditDelete } = usePermissions(session); // بند 87
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);

  const { data: customers = [], isLoading } = useCustomers(session?.tenant_id);
  const { data: settingsData } = useCurrentTenantSettings(session?.tenant_id);
  const { data: contracts = [] } = useInstallmentContracts(session?.tenant_id);
  const { data: installments = [] } = useInstallments(session?.tenant_id);
  const { data: payments = [] } = useInstallmentPayments(session?.tenant_id);
  const { data: promises = [] } = usePromisesToPay(session?.tenant_id);
  const { data: sales = [] } = useSales(session?.tenant_id);
  const createCustomerMutation = useCreateCustomer(session?.tenant_id);
  const updateCustomerMutation = useUpdateCustomer(session?.tenant_id);
  // زرار "حذف" بيفتح نفس الحذف النهائي الكامل بتاع الإعدادات (بند 75): العميل بكل عقوده وأقساطه
  // وتحصيلاته، بكلمة سر المالك على السيرفر — بدل الحذف القديم اللي كان بيرفض أي عميل له عقود.
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [search, setSearch] = useRememberedState("customers:q", "");
  const gracePeriodDays = settingsData?.grace_period_days ?? 3;

  // بند 98 — إجمالي المشتريات والمديونية والتقييم كانوا بيتحسبوا لكل عميل مع كل حرف في البحث أو في
  // فورم العميل، وكل عميل بيلف على كل فواتير وعقود وأقساط وتحصيلات المحل. دلوقتي بيتحسبوا مرة واحدة
  // لما البيانات تتغيّر، وكل عميل بياخد حاجته بس — بنفس الدوال بالظبط، فنفس الأرقام بالحرف.
  const statsByCustomer = useMemo(() => {
    const group = <T,>(rows: T[], key: (r: T) => string) => {
      const m = new Map<string, T[]>();
      for (const r of rows) {
        const k = key(r);
        const list = m.get(k);
        if (list) list.push(r);
        else m.set(k, [r]);
      }
      return m;
    };
    const salesBy = group(sales, (x) => x.customer_id ?? "");
    const contractsBy = group<InstallmentContract>(contracts, (x) => x.customer_id);
    const instBy = group<Installment>(installments, (x) => x.contract_id);
    const payBy = group<InstallmentPayment>(payments, (x) => x.contract_id);
    const promBy = group<PromiseToPay>(promises, (x) => x.contract_id);
    const out = new Map<
      string,
      {
        totalPurchased: number;
        exposure: number;
        assessment: ReturnType<typeof computeCustomerRiskAssessment>;
      }
    >();
    for (const customer of customers) {
      const cContracts = contractsBy.get(customer.id) ?? [];
      const cInst: Installment[] = [];
      const cPay: InstallmentPayment[] = [];
      const cProm: PromiseToPay[] = [];
      for (const c of cContracts) {
        cInst.push(...(instBy.get(c.id) ?? []));
        cPay.push(...(payBy.get(c.id) ?? []));
        cProm.push(...(promBy.get(c.id) ?? []));
      }
      const totalPurchased =
        (salesBy.get(customer.id) ?? []).reduce((sum, s) => sum + (s.total ?? 0), 0) +
        cContracts.reduce((sum, c) => sum + (c.total_amount ?? 0), 0);
      out.set(customer.id, {
        totalPurchased,
        exposure: computeCustomerExposure(customer.id, cContracts, cInst),
        assessment: computeCustomerRiskAssessment(
          customer.id,
          cContracts,
          cInst,
          cPay,
          cProm,
          gracePeriodDays,
        ),
      });
    }
    return out;
  }, [customers, sales, contracts, installments, payments, promises, gracePeriodDays]);

  const filteredCustomers = useMemo(
    () => customers.filter((c) => matchesSearch(search, c.name, c.code, c.phone, c.ledger_book)),
    [customers, search],
  );

  const tableScroll = useRememberedScroll("customers", filteredCustomers.length);
  const { visible: shownCustomers, more } = useRowWindow(filteredCustomers, "customers"); // بند 100

  if (!session) return null;
  // Extracted so nested closures below see a plain `string`, not the `Session | null` union
  // TypeScript falls back to for a captured outer variable inside a function body.
  const actorUserId = session.user_id;

  function startCreate() {
    setForm(EMPTY_FORM);
    setEditingId("new");
  }

  function startEdit(customer: Customer) {
    setForm({
      name: customer.name,
      phone: customer.phone ?? "",
      alt_phone: customer.alt_phone ?? "",
      address: customer.address ?? "",
      notes: customer.notes ?? "",
      ledger_book: customer.ledger_book ?? "",
      join_date: "",
    });
    setEditingId(customer.id);
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const payload = {
      name: form.name.trim(),
      address: form.address.trim(),
      ...(form.phone.trim() && { phone: form.phone.trim() }),
      ...(form.alt_phone.trim() && { alt_phone: form.alt_phone.trim() }),
      ...(form.notes.trim() && { notes: form.notes.trim() }),
    };
    const ledgerBook = form.ledger_book.trim();
    if (editingId === "new") {
      createCustomerMutation.mutate(
        {
          input: { ...payload, ...(ledgerBook && { ledger_book: ledgerBook }) },
          actorUserId,
          ...(form.join_date && { createdAt: dateInputToTimestamp(form.join_date) }),
        },
        {
          onSuccess: () => {
            // بند 96 — من غير نت: العميل اتحفظ على الجهاز وبيظهر في القايمة، وكوده بييجي مع النت.
            if (isOfflineNow()) {
              toast.success("العميل اتحفظ على الجهاز — هيتسجّل وياخد كوده أول ما النت يرجع");
            }
          },
          onError: (e) => toast.error(e instanceof Error ? e.message : "حدث خطأ"),
        },
      );
    } else if (editingId) {
      // null صريح عشان مسح الدفتر من التعديل يتحفظ فعلًا (مش يتجاهل).
      updateCustomerMutation.mutate({
        id: editingId,
        patch: { ...payload, ledger_book: ledgerBook || null },
        actorUserId,
      });
    }
    setEditingId(null);
    setForm(EMPTY_FORM);
  }

  function toggleStatus(customer: Customer) {
    updateCustomerMutation.mutate({
      id: customer.id,
      patch: { status: customer.status === "active" ? "inactive" : "active" },
      actorUserId,
    });
  }

  return (
    <div className="flex min-h-screen bg-background">
      <AppSidebar session={session} />
      <main className="flex-1 mx-auto max-w-5xl px-4 py-8">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold text-foreground">العملاء</h1>
          {editingId === null && (
            <button
              onClick={startCreate}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              + إضافة عميل
            </button>
          )}
        </div>

        {editingId !== null && (
          <form
            onSubmit={handleSubmit}
            className="mt-4 space-y-3 rounded-xl border border-border bg-card p-5 shadow-sm"
          >
            <h2 className="text-sm font-bold text-foreground">
              {editingId === "new" ? "عميل جديد" : "تعديل بيانات العميل"}
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="الاسم *">
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="form-input"
                />
              </Field>
              <Field label="العنوان *">
                <input
                  required
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="form-input"
                />
              </Field>
              <Field label="الهاتف (اختياري)">
                <input
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="form-input"
                  dir="ltr"
                />
              </Field>
              <Field label="هاتف بديل (اختياري)">
                <input
                  value={form.alt_phone}
                  onChange={(e) => setForm({ ...form, alt_phone: e.target.value })}
                  className="form-input"
                  dir="ltr"
                />
              </Field>
              <Field label="الدفتر (اختياري — نص حر)">
                <input
                  value={form.ledger_book}
                  onChange={(e) => setForm({ ...form, ledger_book: e.target.value })}
                  placeholder="مثلًا: دفتر 3 / دفتر الحاج محمد"
                  className="form-input"
                />
              </Field>
              {editingId === "new" && (
                <Field label="تاريخ الانضمام (سيبه فاضي لو دلوقتي)">
                  <DateInput
                    value={form.join_date}
                    onChange={(v) => setForm({ ...form, join_date: v })}
                  />
                </Field>
              )}
            </div>
            <Field label="ملاحظات">
              <textarea
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="form-input"
                rows={2}
              />
            </Field>
            <div className="flex gap-2">
              <button
                type="submit"
                className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
              >
                حفظ
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setForm(EMPTY_FORM);
                }}
                className="rounded-md border border-input px-4 py-2 text-sm font-medium text-foreground hover:bg-accent"
              >
                إلغاء
              </button>
            </div>
          </form>
        )}

        <label className="mt-6 block max-w-sm space-y-1">
          <span className="text-xs font-medium text-foreground">بحث عن عميل</span>
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder="اكتب اسم العميل (أو كوده/تليفونه/دفتره)..."
          />
        </label>

        <div
          ref={tableScroll}
          className="mt-3 max-h-[26rem] overflow-y-auto overflow-x-auto rounded-xl border border-border bg-card"
        >
          <table className="w-full text-right text-sm">
            <thead className="sticky top-0 z-10 border-b border-border bg-card text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">الكود</th>
                <th className="px-4 py-3 font-medium">الاسم</th>
                <th className="px-4 py-3 font-medium">الهاتف</th>
                <th className="px-4 py-3 font-medium">العنوان</th>
                <th className="px-4 py-3 font-medium">الدفتر</th>
                <th className="px-4 py-3 font-medium">إجمالي المشتريات</th>
                <th className="px-4 py-3 font-medium">المديونية الحالية</th>
                <th className="px-4 py-3 font-medium">التقييم</th>
                <th className="px-4 py-3 font-medium">الحالة</th>
                <th className="px-4 py-3 font-medium"></th>
              </tr>
            </thead>
            <tbody>
              {shownCustomers.map((customer) => {
                const stats = statsByCustomer.get(customer.id);
                const totalPurchased = stats?.totalPurchased ?? 0;
                const exposure = stats?.exposure ?? 0;
                return (
                  <tr key={customer.id} className="border-b border-border last:border-0">
                    <td className="px-4 py-3 text-muted-foreground" dir="ltr">
                      {customer.code}
                    </td>
                    <td className="px-4 py-3 font-medium text-foreground">
                      <Link
                        to="/customers/$id"
                        params={{ id: customer.id }}
                        className="hover:underline"
                      >
                        {customer.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground" dir="ltr">
                      {customer.phone ?? "—"}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{customer.address ?? "—"}</td>
                    <td className="px-4 py-3 text-foreground">{customer.ledger_book || "—"}</td>
                    <td className="px-4 py-3 font-medium text-foreground" dir="ltr">
                      {totalPurchased.toLocaleString("ar-EG")} ج.م
                    </td>
                    <td
                      className={`px-4 py-3 font-medium ${exposure > 0 ? "text-warning" : "text-muted-foreground"}`}
                      dir="ltr"
                    >
                      {exposure.toLocaleString("ar-EG")} ج.م
                    </td>
                    <td className="px-4 py-3">
                      <RiskBadge
                        assessment={
                          stats?.assessment ??
                          computeCustomerRiskAssessment(
                            customer.id,
                            [],
                            [],
                            [],
                            [],
                            gracePeriodDays,
                          )
                        }
                      />
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={
                          customer.status === "active"
                            ? "rounded-full bg-success/15 px-2 py-0.5 text-xs font-medium text-success"
                            : "rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground"
                        }
                      >
                        {customer.status === "active" ? "نشط" : "موقوف"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-left">
                      {canEditDelete && (
                        <button
                          onClick={() => startEdit(customer)}
                          className="ml-2 text-xs font-medium text-primary hover:underline"
                        >
                          تعديل
                        </button>
                      )}
                      {canEditDelete && (
                        <button
                          onClick={() => toggleStatus(customer)}
                          className="ml-2 text-xs font-medium text-muted-foreground hover:underline"
                        >
                          {customer.status === "active" ? "إيقاف" : "تفعيل"}
                        </button>
                      )}
                      {canEditDelete && (
                        <button
                          onClick={() => setDeletingId(customer.id)}
                          className="text-xs font-medium text-destructive hover:underline"
                        >
                          حذف
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              <MoreRows more={more} colSpan={10} />
              {filteredCustomers.length === 0 && (
                <tr>
                  <td colSpan={10} className="px-4 py-6 text-center text-muted-foreground">
                    {isLoading
                      ? "جارٍ التحميل..."
                      : customers.length === 0
                        ? "لا يوجد عملاء بعد."
                        : "مفيش عميل بالاسم ده."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {deletingId &&
          typeof document !== "undefined" &&
          // Portal على body مباشرة: النافذة متتأثرش بأي scroll/transform في الصفحة، ودايمًا قد
          // الشاشة — والكارت نفسه ليه scroll داخلي (max-h = ارتفاع الشاشة)، فمفيش داعي لـzoom out.
          createPortal(
            <div
              className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-3"
              onClick={(e) => {
                if (e.target === e.currentTarget) setDeletingId(null);
              }}
            >
              <div className="max-h-[calc(100dvh-1.5rem)] w-full max-w-lg overflow-y-auto overscroll-contain rounded-xl">
                <CustomerPermanentDelete
                  tenantId={session.tenant_id}
                  userId={actorUserId}
                  presetCustomerId={deletingId}
                  onClose={() => setDeletingId(null)}
                />
              </div>
            </div>,
            document.body,
          )}
      </main>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium text-foreground">{label}</span>
      {children}
    </label>
  );
}
