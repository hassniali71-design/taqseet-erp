import { createFileRoute, Link } from "@tanstack/react-router";
import { usePermissions } from "@/hooks/use-permissions";
import { lazy, Suspense, useMemo, useState } from "react";
import {
  AlertTriangle,
  Clock,
  Eye,
  EyeOff,
  Landmark,
  PackageX,
  Percent,
  ReceiptText,
  Truck,
  Users,
  Wallet,
} from "lucide-react";
import { AppSidebar } from "@/components/AppSidebar";
import { LinkCard, Panel } from "@/components/ui/StatCard";
import { getEffectiveInstallmentStatus } from "@/lib/data-store";
import { computeStockByProduct, groupRows } from "@/lib/group-rows";
import {
  computeAccountBalance,
  useCurrentTenant,
  useCurrentTenantSettings,
  useCustomers,
  useDeliveryOrders,
  useExpenses,
  useInstallmentContracts,
  useInstallments,
  useInventoryMovements,
  useProducts,
  useProductSerials,
  useSales,
  useTreasuryAccounts,
  useTreasuryMovements,
} from "@/lib/supabase-queries";
import { useOwnerPasswordConfirm } from "@/hooks/use-owner-password-confirm";
import { useRequireSession } from "@/hooks/use-session";

// بند 100 — ملف الرسم البياني أكبر ملف في البرنامج؛ بيتحمّل لوحده بعد ما الأرقام تظهر.
const SalesTrendChart = lazy(() =>
  import("@/components/ui/Charts").then((m) => ({ default: m.SalesTrendChart })),
);

export const Route = createFileRoute("/dashboard")({
  component: DashboardPage,
});

function isSameDay(isoDate: string, ref: Date): boolean {
  const d = new Date(isoDate);
  return (
    d.getFullYear() === ref.getFullYear() &&
    d.getMonth() === ref.getMonth() &&
    d.getDate() === ref.getDate()
  );
}

const MONTH_LABELS_AR = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
];

function DashboardPage() {
  const session = useRequireSession();
  // بند 87 — كل كارت بيظهر بس لو صفحته مسموحة (رصيد الخزينة والتقارير لصاحب الصلاحية بس)
  const access = usePermissions(session);
  // اللوحة سرية افتراضيًا — الأرقام المالية مخفية لحد ما الأونر يدخل الباسورد يظهرها، مش
  // العكس (ظاهرة افتراضيًا وتقدر تخفيها).
  const [hideMoney, setHideMoney] = useState(true);
  const { requestConfirm, dialog } = useOwnerPasswordConfirm();

  const { data: tenant } = useCurrentTenant(session?.tenant_id);
  const { data: customers = [] } = useCustomers(session?.tenant_id);
  const { data: products = [] } = useProducts(session?.tenant_id);
  const { data: allSales = [] } = useSales(session?.tenant_id);
  const { data: settingsData } = useCurrentTenantSettings(session?.tenant_id);
  const { data: contractsAll = [] } = useInstallmentContracts(session?.tenant_id);
  const { data: allInstallments = [] } = useInstallments(session?.tenant_id);
  const { data: allSerials = [] } = useProductSerials(session?.tenant_id);
  const { data: allMovements = [] } = useInventoryMovements(session?.tenant_id);
  const { data: allDeliveryOrders = [] } = useDeliveryOrders(session?.tenant_id);
  const { data: allExpenses = [] } = useExpenses(session?.tenant_id);
  const { data: allAccounts = [] } = useTreasuryAccounts(session?.tenant_id);
  const { data: allTreasuryMovements = [] } = useTreasuryMovements(session?.tenant_id);

  const graceDays = settingsData?.grace_period_days ?? 3;
  // بند 100 — كانت بتتحسب مع كل رسم للصفحة، وكل عقد بيلف على كل أقساط المحل. نفس الشروط والأرقام.
  const dayKey = new Date().toDateString();
  const { contracts, dueTodayAmount, overdueAmount, overdueCount } = useMemo(() => {
    void dayKey; // اليوم اتغيّر = الأقساط المستحقة اتغيّرت
    const contracts = contractsAll.filter(
      (c) => c.status !== "settled" && c.status !== "settled_early",
    );
    const linesBy = groupRows(allInstallments, (i) => i.contract_id);
    let dueTodayAmount = 0;
    let overdueAmount = 0;
    let overdueCount = 0;
    for (const contract of contracts) {
      for (const line of linesBy.get(contract.id) ?? []) {
        if (line.status === "waived" || line.status === "rescheduled") continue;
        const outstanding = Math.max(0, line.amount - line.paid_amount);
        if (outstanding <= 0) continue;
        const effective = getEffectiveInstallmentStatus(line, graceDays);
        if (effective === "due") dueTodayAmount += outstanding;
        if (effective === "overdue") {
          overdueAmount += outstanding;
          overdueCount += 1;
        }
      }
    }
    return { contracts, dueTodayAmount, overdueAmount, overdueCount };
  }, [contractsAll, allInstallments, graceDays, dayKey]);

  const lowStockProducts = useMemo(() => {
    const stock = computeStockByProduct(products, allSerials, allMovements);
    return products.filter(
      (p) => p.active && !p.serial_required && (stock.get(p.id) ?? 0) < p.min_stock,
    );
  }, [products, allSerials, allMovements]);

  if (!session) return null;

  const sales = allSales.filter((s) => s.status === "completed");

  const today = new Date();
  const todaySalesTotal = sales
    .filter((s) => isSameDay(s.created_at, today))
    .reduce((sum, s) => sum + s.total, 0);

  const last5Months = Array.from({ length: 5 }, (_, i) => {
    const monthDate = new Date(today.getFullYear(), today.getMonth() - (4 - i), 1);
    const total = sales
      .filter((s) => {
        const d = new Date(s.created_at);
        return d.getFullYear() === monthDate.getFullYear() && d.getMonth() === monthDate.getMonth();
      })
      .reduce((sum, s) => sum + s.total, 0);
    return { label: MONTH_LABELS_AR[monthDate.getMonth()] ?? "", value: total };
  });

  const pendingDeliveries = allDeliveryOrders.filter((d) => d.status !== "delivered").length;
  const pendingExpenses = allExpenses.filter((e) => e.needs_approval).length;
  const cashierAccount = allAccounts.find((a) => a.kind === "cashier");
  const cashierBalance = cashierAccount
    ? computeAccountBalance(cashierAccount.id, allTreasuryMovements)
    : 0;

  const money = (n: number) => (hideMoney ? "••••" : `${n.toLocaleString("ar-EG")} ج.م`);

  async function toggleHideMoney() {
    if (!hideMoney) {
      setHideMoney(true);
      return;
    }
    const confirmed = await requestConfirm();
    if (confirmed) setHideMoney(false);
  }

  return (
    <div className="flex min-h-screen bg-background">
      <AppSidebar session={session} />
      <main className="flex-1 mx-auto max-w-6xl px-4 py-8">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl text-foreground">لوحة التحكم</h1>
            <p className="mt-1 text-sm font-bold text-muted-foreground">
              محل: {tenant?.name} — حالة الاشتراك: {tenant?.status}
            </p>
          </div>
          <button
            onClick={() => void toggleHideMoney()}
            className="flex items-center gap-1.5 rounded-md border border-input px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
          >
            {hideMoney ? (
              <>
                <Eye className="h-3.5 w-3.5" /> إظهار الأرقام المالية
              </>
            ) : (
              <>
                <EyeOff className="h-3.5 w-3.5" /> إخفاء الأرقام المالية
              </>
            )}
          </button>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3">
          {access.canOpen("/reports") && (
            <Link to="/reports">
              <LinkCard
                label="مبيعات اليوم"
                value={money(todaySalesTotal)}
                cta="عرض تقرير المبيعات ←"
                icon={Wallet}
                tone="navy"
                valueDir="ltr"
              />
            </Link>
          )}
          {access.canOpen("/collections") && (
            <Link to="/collections">
              <LinkCard
                label="مستحق اليوم (تقسيط)"
                value={money(dueTodayAmount)}
                cta="فتح التحصيل ←"
                icon={Clock}
                tone="teal"
                valueDir="ltr"
              />
            </Link>
          )}
          {access.canOpen("/collections") && (
            <Link to="/collections">
              <LinkCard
                label="متأخرات (تقسيط)"
                value={money(overdueAmount)}
                cta="فتح التحصيل ←"
                icon={AlertTriangle}
                tone={overdueCount > 0 ? "danger" : "navy"}
                valueDir="ltr"
                {...(overdueCount > 0 && { sub: `${overdueCount} قسط متأخر` })}
              />
            </Link>
          )}
          {access.canOpen("/treasury") && (
            <Link to="/treasury">
              <LinkCard
                label="رصيد خزينة الكاشير"
                value={money(cashierBalance)}
                cta="فتح الخزينة ←"
                icon={Landmark}
                tone="teal"
                valueDir="ltr"
              />
            </Link>
          )}
          {access.canOpen("/reports") && (
            <Link to="/reports">
              <LinkCard
                label="فواتير كاش / عقود تقسيط"
                value={`${sales.length} كاش`}
                sub={`${contractsAll.length} عقد تقسيط`}
                cta="عرض تقرير المبيعات ←"
                icon={ReceiptText}
                tone="navy"
              />
            </Link>
          )}
          {access.canOpen("/customers") && (
            <Link to="/customers">
              <LinkCard
                label="عملاء"
                value={String(customers.length)}
                cta="إدارة العملاء ←"
                icon={Users}
                tone="teal"
              />
            </Link>
          )}
          {access.canOpen("/collections") && (
            <Link to="/collections">
              <LinkCard
                label="عقود تقسيط مفتوحة"
                value={String(contracts.length)}
                cta="فتح التحصيل ←"
                icon={Percent}
                tone="navy"
              />
            </Link>
          )}
          {access.canOpen("/products") && (
            <Link to="/products">
              <LinkCard
                label="أجهزة تحت الحد الأدنى"
                value={String(lowStockProducts.length)}
                cta="إدارة الأجهزة ←"
                icon={PackageX}
                tone={lowStockProducts.length > 0 ? "danger" : "teal"}
              />
            </Link>
          )}
          {access.canOpen("/deliveries") && (
            <Link to="/deliveries">
              <LinkCard
                label="توصيلات جارية"
                value={String(pendingDeliveries)}
                cta="فتح التوصيل ←"
                icon={Truck}
                tone="navy"
              />
            </Link>
          )}
        </div>

        <div className="mt-6">
          <Panel title="المبيعات آخر 5 شهور" description="إجمالي المبيعات النقدية المكتملة شهريًا">
            <Suspense fallback={<div className="h-[220px]" />}>
              <SalesTrendChart data={last5Months} />
            </Suspense>
          </Panel>
        </div>

        {(overdueCount > 0 || lowStockProducts.length > 0 || pendingExpenses > 0) && (
          <div className="mt-6 rounded-2xl border-2 border-warning/40 bg-warning/5 p-5">
            <h2 className="text-sm text-foreground">قرارات تحتاج انتباه</h2>
            <ul className="mt-2 space-y-1 text-sm font-bold text-muted-foreground">
              {overdueCount > 0 && (
                <li>
                  <Link to="/collections" className="text-primary hover:underline">
                    {overdueCount} قسط متأخر بإجمالي {money(overdueAmount)} ←
                  </Link>
                </li>
              )}
              {lowStockProducts.length > 0 && (
                <li>
                  <Link to="/products" className="text-primary hover:underline">
                    {lowStockProducts.length} صنف تحت الحد الأدنى للمخزون ←
                  </Link>
                </li>
              )}
              {pendingExpenses > 0 && (
                <li>
                  <Link to="/expenses" className="text-primary hover:underline">
                    {pendingExpenses} مصروف يحتاج اعتماد ←
                  </Link>
                </li>
              )}
            </ul>
          </div>
        )}
      </main>
      {dialog}
    </div>
  );
}
