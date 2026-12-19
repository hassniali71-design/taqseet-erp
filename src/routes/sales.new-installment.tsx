import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { reservedQty } from "@/lib/customer-account";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { AppSidebar } from "@/components/AppSidebar";
import { DateInput } from "@/components/ui/DateInput";
import { PartnerDealPicker } from "@/components/ui/PartnerDealPicker";
import { SearchPicker } from "@/components/ui/SearchPicker";
import { subscribeData } from "@/lib/data-store";
import { calculateFinance, generateSchedule } from "@/lib/finance-engine";
import {
  computeCustomerExposure,
  computeProductStock,
  dateInputToTimestamp,
  useCreateCustomer,
  useCreateInstallmentContract,
  useCreateInstallmentPlan,
  useCreateProduct,
  useCurrentTenantSettings,
  useCustomers,
  useInstallmentContracts,
  useInstallmentPlans,
  useInstallments,
  useInventoryMovements,
  usePartners,
  useProductSerials,
  useProducts,
  usePurchases,
  useReceiveStock,
  useReservations,
  isOfflineNow,
  queueOfflineProduct,
} from "@/lib/supabase-queries";
import { useRequireSession } from "@/hooks/use-session";
import { forgetDraft, hasDraft, useDraftField } from "@/hooks/use-remembered-state";
import { DraftBanner } from "@/components/DraftBanner";
import { useTenantFeatures } from "@/hooks/use-tenant-features";
import { takeInstallmentHandoff } from "@/lib/sale-handoff";
import { useErrorSound } from "@/hooks/use-error-sound";
import { playSound } from "@/lib/sounds";
import { newOperationId, pendingStockEffects, useOutbox } from "@/lib/outbox";
import type { OfflineNewCustomer } from "@/lib/supabase-queries";

export const Route = createFileRoute("/sales/new-installment")({
  component: NewInstallmentSalePage,
});

type CartLine = {
  product_id: string;
  serial_id?: string;
  quantity: number;
  // Snapshot for display only — createInstallmentContract re-resolves everything from the store.
  product_name: string;
  serial_number?: string;
  unit_price: number;
};

function NewInstallmentSalePage() {
  const session = useRequireSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [, forceRerender] = useState(0);
  const [customerId, setCustomerId] = useDraftField("installment", "customerId", "");
  const [cart, setCart] = useDraftField<CartLine[]>("installment", "cart", []);
  const [selectedProductId, setSelectedProductId] = useState("");
  const [selectedSerialId, setSelectedSerialId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unitPriceOverride, setUnitPriceOverride] = useState("");
  const [downPayment, setDownPayment] = useDraftField("installment", "downPayment", "0");
  const [planId, setPlanId] = useDraftField("installment", "planId", "");
  const [customPlan, setCustomPlan] = useDraftField("installment", "customPlan", false);
  const [customDuration, setCustomDuration] = useDraftField("installment", "customDuration", "12");
  const [customRate, setCustomRate] = useDraftField("installment", "customRate", "0");
  const [contractDate, setContractDate] = useDraftField("installment", "contractDate", "");
  const [error, setError] = useState<string | null>(null);
  // بند 99 — كان فيه فاتورة متسابة لما الصفحة فتحت؟
  const [hadDraft, setHadDraft] = useState(() => hasDraft("installment"));
  const [selectedPartnerIds, setSelectedPartnerIds] = useDraftField<string[]>(
    "installment",
    "selectedPartnerIds",
    [],
  );
  const [partnerSplits, setPartnerSplits] = useDraftField<Record<string, string>>(
    "installment",
    "partnerSplits",
    {},
  );
  const [partnerProfitShares, setPartnerProfitShares] = useDraftField<Record<string, string>>(
    "installment",
    "partnerProfitShares",
    {},
  );

  const [showNewCustomerForm, setShowNewCustomerForm] = useState(false);
  const [newCustomerName, setNewCustomerName] = useState("");
  const [newCustomerAddress, setNewCustomerAddress] = useState("");
  const [newCustomerPhone, setNewCustomerPhone] = useState("");
  const [newCustomerNotes, setNewCustomerNotes] = useState("");
  const [newCustomerLedgerBook, setNewCustomerLedgerBook] = useState("");
  const [newCustomerError, setNewCustomerError] = useState<string | null>(null);
  // عميل جديد اتعمل والنت فاصل (بند 80): بيتحفظ مع العقد ويتسجّل معاه لما النت يرجع.
  const [offlineNewCustomer, setOfflineNewCustomer] = useDraftField<OfflineNewCustomer | null>(
    "installment",
    "offlineNewCustomer",
    null,
  );

  const [showNewProductForm, setShowNewProductForm] = useState(false);
  const [newProductName, setNewProductName] = useState("");
  const [newProductCost, setNewProductCost] = useState("");
  const [newProductPrice, setNewProductPrice] = useState("");
  const [newProductQty, setNewProductQty] = useState("1");
  const [newProductError, setNewProductError] = useState<string | null>(null);

  useEffect(() => subscribeData(() => forceRerender((n) => n + 1)), []);
  // بند 91 — جاي من «قسّط الباقي» في البيع الكاش: نفس السلة والعميل، والمدفوع = المقدّم.
  useEffect(() => {
    const h = takeInstallmentHandoff();
    if (!h) return;
    setCustomerId(h.customerId);
    setCart(h.items);
    setDownPayment(String(h.downPayment));
    setHadDraft(false);
    toast.info("السلة والمدفوع جايين من البيع الكاش — اختار الخطة وأكّد");
    // مرة واحدة بس أول ما الصفحة تفتح (الـsetters ثابتين).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // بند 92 — رأس مال واحد: مفيش اختيار شريك للصفقة.
  const capitalPool = useTenantFeatures(session?.tenant_id).partners_mode === "capital_pool";
  // بند 93 — المحجوز للعرايس مش متاح للبيع (في محل الحساب الجاري بس).
  const reservationsOn = useTenantFeatures(session?.tenant_id).customer_accounts_enabled;
  const { data: allReservations = [] } = useReservations(session?.tenant_id, reservationsOn);

  const { data: settingsData } = useCurrentTenantSettings(session?.tenant_id);
  const { data: allCustomers = [] } = useCustomers(session?.tenant_id);
  const { data: allProducts = [] } = useProducts(session?.tenant_id);
  const { data: allPlans = [] } = useInstallmentPlans(session?.tenant_id);
  const { data: allSerials = [] } = useProductSerials(session?.tenant_id);
  const { data: allMovements = [] } = useInventoryMovements(session?.tenant_id);
  const { data: allContracts = [] } = useInstallmentContracts(session?.tenant_id);
  const { data: allInstallments = [] } = useInstallments(session?.tenant_id);
  const { data: allPartners = [] } = usePartners(session?.tenant_id);
  const { data: allPurchases = [] } = usePurchases(session?.tenant_id);
  const createContractMutation = useCreateInstallmentContract(session?.tenant_id);
  const outbox = useOutbox(session?.tenant_id);
  useErrorSound(error, newCustomerError, newProductError);
  const createPlanMutation = useCreateInstallmentPlan(session?.tenant_id);
  const createCustomerMutation = useCreateCustomer(session?.tenant_id);
  const createProductMutation = useCreateProduct(session?.tenant_id);
  const receiveStockMutation = useReceiveStock(session?.tenant_id);

  if (!session) return null;
  const actorUserId = session.user_id;

  const settings = settingsData ?? {
    min_down_payment_pct: 10,
    credit_hold_days: 7,
  };
  const customers = [
    ...(offlineNewCustomer
      ? [
          {
            ...offlineNewCustomer,
            tenant_id: session.tenant_id,
            code: "عميل جديد — مستني النت",
            status: "active" as const,
            created_at: new Date().toISOString(),
          } as unknown as (typeof allCustomers)[number],
        ]
      : []),
    ...allCustomers.filter((c) => c.status === "active"),
  ];
  const isOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;
  const products = allProducts.filter((p) => p.active);
  const plans = allPlans.filter((p) => p.active);
  const customer = customers.find((c) => c.id === customerId);

  const selectedProduct = products.find((p) => p.id === selectedProductId);
  const availableSerials = selectedProduct?.serial_required
    ? allSerials.filter((s) => s.product_id === selectedProduct.id && s.status === "available")
    : [];
  const cartedSerialIds = new Set(cart.map((l) => l.serial_id).filter(Boolean));
  // سيريالات اتباعت في عقود مؤقتة لسه مستنية النت (بند 80) — متتعرضش تاني.
  // (بند 95: والفواتير الكاش المستنية كمان.)
  const pendingFx = pendingStockEffects(outbox);
  const queuedSerialIds = pendingFx.serialIds;
  const usableSerials = availableSerials.filter(
    (s) => !cartedSerialIds.has(s.id) && !queuedSerialIds.has(s.id),
  );
  const stockForSelected = selectedProduct
    ? computeProductStock(
        selectedProduct.id,
        selectedProduct.serial_required,
        allSerials,
        allMovements,
      )
    : 0;
  const alreadyCartedQty = cart
    .filter((l) => l.product_id === selectedProductId)
    .reduce((sum, l) => sum + l.quantity, 0);
  const remainingStock =
    stockForSelected -
    alreadyCartedQty +
    pendingFx.movements
      .filter((m) => m.product_id === selectedProductId)
      .reduce((sum, m) => sum + m.quantity, 0) -
    (reservationsOn && selectedProductId ? reservedQty(selectedProductId, allReservations) : 0);

  function addLine() {
    setError(null);
    if (!selectedProduct) {
      setError("اختر جهاز أولًا");
      return;
    }
    const unitPrice = Number(unitPriceOverride) || selectedProduct.cash_price;
    if (unitPrice <= 0) {
      setError("السعر لازم يكون أكبر من صفر");
      return;
    }
    if (selectedProduct.serial_required) {
      if (!selectedSerialId) {
        setError("اختر سيريال");
        return;
      }
      const serial = usableSerials.find((s) => s.id === selectedSerialId);
      if (!serial) {
        setError("السيريال غير متاح");
        return;
      }
      setCart((prev) => [
        ...prev,
        {
          product_id: selectedProduct.id,
          serial_id: serial.id,
          serial_number: serial.serial_number,
          product_name: selectedProduct.name,
          quantity: 1,
          unit_price: unitPrice,
        },
      ]);
      setSelectedSerialId("");
    } else {
      const qty = Number(quantity) || 0;
      if (qty <= 0 || qty > remainingStock) {
        setError(`كمية غير صحيحة (متاح ${remainingStock})`);
        return;
      }
      setCart((prev) => [
        ...prev,
        {
          product_id: selectedProduct.id,
          product_name: selectedProduct.name,
          quantity: qty,
          unit_price: unitPrice,
        },
      ]);
      setQuantity("1");
    }
    playSound("tap");
    setSelectedProductId("");
    setUnitPriceOverride("");
  }

  function removeLine(index: number) {
    setCart((prev) => prev.filter((_, i) => i !== index));
  }

  // إنشاء عميل جديد من جوّه شاشة عقد التقسيط نفسها — التقسيط أصلاً لازم عميل مسجّل، فده أهم
  // مكان يحتاجه فيه البائع لعميل جاي "من بره" لأول مرة. نفس الحد الأدنى المطلوب في كل مكان
  // تاني (الاسم والعنوان بس).
  async function handleCreateNewCustomer() {
    setNewCustomerError(null);
    if (!newCustomerName.trim()) {
      setNewCustomerError("اسم العميل مطلوب");
      return;
    }
    if (!newCustomerAddress.trim()) {
      setNewCustomerError("عنوان العميل مطلوب");
      return;
    }
    if (isOffline()) {
      const pending: OfflineNewCustomer = {
        id: newOperationId(),
        name: newCustomerName.trim(),
        address: newCustomerAddress.trim(),
        ...(newCustomerPhone.trim() && { phone: newCustomerPhone.trim() }),
        ...(newCustomerNotes.trim() && { notes: newCustomerNotes.trim() }),
        ...(newCustomerLedgerBook.trim() && { ledger_book: newCustomerLedgerBook.trim() }),
      };
      setOfflineNewCustomer(pending);
      setCustomerId(pending.id);
      setShowNewCustomerForm(false);
      setNewCustomerName("");
      setNewCustomerAddress("");
      setNewCustomerPhone("");
      setNewCustomerNotes("");
      setNewCustomerLedgerBook("");
      return;
    }
    try {
      const customer = await createCustomerMutation.mutateAsync({
        input: {
          name: newCustomerName.trim(),
          address: newCustomerAddress.trim(),
          ...(newCustomerPhone.trim() && { phone: newCustomerPhone.trim() }),
          ...(newCustomerNotes.trim() && { notes: newCustomerNotes.trim() }),
          ...(newCustomerLedgerBook.trim() && { ledger_book: newCustomerLedgerBook.trim() }),
        },
        actorUserId,
      });
      setCustomerId(customer.id);
      setShowNewCustomerForm(false);
      setNewCustomerName("");
      setNewCustomerAddress("");
      setNewCustomerPhone("");
      setNewCustomerNotes("");
      setNewCustomerLedgerBook("");
    } catch (e) {
      setNewCustomerError(e instanceof Error ? e.message : "حدث خطأ");
    }
  }

  // إنشاء جهاز جديد من جوّه شاشة عقد التقسيط نفسها — نفس منطق sales.new.tsx بالظبط: بالكمية
  // بس (بدون سيريال)، والكمية بتتسجل فورًا كمخزون افتتاحي عشان تبقى متاحة للتقسيط على طول.
  async function handleCreateNewProduct() {
    setNewProductError(null);
    if (!newProductName.trim()) {
      setNewProductError("اسم الجهاز مطلوب");
      return;
    }
    const price = Number(newProductPrice);
    if (!newProductPrice || price <= 0) {
      setNewProductError("أدخل سعر بيع صحيح");
      return;
    }
    const qty = Number(newProductQty) || 0;
    if (qty <= 0) {
      setNewProductError("أدخل كمية صحيحة");
      return;
    }
    const cost = Number(newProductCost);
    if (!newProductCost || cost <= 0) {
      setNewProductError(
        "أدخل تكلفة شراء صحيحة (لازم تكون أكبر من صفر) — عليها بيتحسب نصيب الشركاء من الربح",
      );
      return;
    }
    const newProductInput = {
      name: newProductName.trim(),
      unit: "قطعة",
      cost_price: cost,
      cash_price: price,
      installment_price: price,
      min_stock: 0,
      max_stock: 0,
      serial_required: false,
    };
    try {
      let product;
      if (isOfflineNow() && session) {
        // بند 94 — من غير نت: الصنف ورصيده بيتحفظوا على الجهاز ويتبعتوا قبل الفاتورة.
        product = await queueOfflineProduct(
          session.tenant_id,
          actorUserId,
          newProductInput,
          qty,
          "إضافة سريعة وقت البيع",
        );
        await queryClient.invalidateQueries({ queryKey: ["products", session.tenant_id] });
        await queryClient.invalidateQueries({
          queryKey: ["inventory_movements", session.tenant_id],
        });
      } else {
        product = await createProductMutation.mutateAsync({
          input: newProductInput,
          actorUserId,
        });
        await receiveStockMutation.mutateAsync({
          product,
          quantity: qty,
          serialNumbers: undefined,
          actorUserId,
          reference: "إضافة سريعة وقت البيع",
        });
      }
      setSelectedProductId(product.id);
      setUnitPriceOverride(String(price));
      setQuantity(String(qty));
      setShowNewProductForm(false);
      setNewProductName("");
      setNewProductCost("");
      setNewProductPrice("");
      setNewProductQty("1");
    } catch (e) {
      setNewProductError(e instanceof Error ? e.message : "حدث خطأ");
    }
  }

  const cashSubtotal = cart.reduce((sum, l) => sum + l.unit_price * l.quantity, 0);
  const downPaymentNum = Number(downPayment) || 0;
  const minDownPayment =
    Math.round(cashSubtotal * (settings.min_down_payment_pct / 100) * 100) / 100;
  const principal = Math.round((cashSubtotal - downPaymentNum) * 100) / 100;
  const plan = customPlan
    ? { duration_months: Number(customDuration) || 0, rate_pct: Number(customRate) || 0 }
    : plans.find((p) => p.id === planId);
  const preview = plan && principal > 0 ? calculateFinance(principal, plan.rate_pct) : null;
  const schedulePreview =
    plan && preview ? generateSchedule(preview.totalAmount, plan.duration_months) : [];

  const exposure = customer
    ? computeCustomerExposure(customer.id, allContracts, allInstallments)
    : 0;

  const cartCost = cart.reduce((sum, l) => {
    const product = allProducts.find((p) => p.id === l.product_id);
    return sum + (product?.cost_price ?? 0) * l.quantity;
  }, 0);
  const distinctProductIds = new Set(cart.map((l) => l.product_id));
  const singleProductId = distinctProductIds.size === 1 ? cart[0]?.product_id : undefined;
  const activePartners = allPartners.filter((p) => p.active);

  function submitContract(
    finalPlanId: string,
    newPlan?: { id: string; duration_months: number; rate_pct: number },
  ) {
    const usingOfflineCustomer = offlineNewCustomer && offlineNewCustomer.id === customerId;
    createContractMutation.mutate(
      {
        input: {
          customer_id: customerId,
          items: cart.map((l) => ({
            product_id: l.product_id,
            quantity: l.quantity,
            unit_price: l.unit_price,
            ...(l.serial_id && { serial_id: l.serial_id }),
          })),
          down_payment: downPaymentNum,
          plan_id: finalPlanId,
        },
        actorUserId,
        ...(contractDate && { createdAt: dateInputToTimestamp(contractDate) }),
        ...(usingOfflineCustomer && { newCustomer: offlineNewCustomer }),
        ...(newPlan && { newPlan }),
        partners: {
          cashSubtotal,
          cartCost,
          ...(singleProductId ? { singleProductId } : {}),
          partners: selectedPartnerIds.map((partnerId) => {
            const partner = activePartners.find((p) => p.id === partnerId);
            return {
              partnerId,
              splitPct: Number(partnerSplits[partnerId]) || 0,
              profitSharePct:
                Number(partnerProfitShares[partnerId] ?? partner?.profit_share_pct) || 0,
            };
          }),
        },
      },
      {
        onSuccess: (result) => {
          if (result.queued) {
            playSound("done");
            forgetDraft("installment");
            setOfflineNewCustomer(null);
            toast.success(
              "اتحفظ كعقد مؤقت على الجهاز — هيتبعت لوحده وياخد رقمه الحقيقي أول ما النت يرجع",
            );
            void navigate({ to: "/dashboard" });
            return;
          }
          playSound("success");
          forgetDraft("installment");
          void navigate({ to: "/contracts/$id", params: { id: result.contract.id } });
        },
        onError: (e) => setError(e instanceof Error ? e.message : "حدث خطأ"),
      },
    );
  }

  function handleConfirm() {
    setError(null);
    if (!customerId) {
      setError("اختر عميل — التقسيط لازم يكون على عميل مسجّل");
      return;
    }
    if (customPlan) {
      if (!customDuration || Number(customDuration) <= 0) {
        setError("أدخل مدة التقسيط بالشهور");
        return;
      }
      if (isOffline()) {
        const newPlan = {
          id: newOperationId(),
          duration_months: Number(customDuration),
          rate_pct: Number(customRate) || 0,
        };
        submitContract(newPlan.id, newPlan);
        return;
      }
      createPlanMutation.mutate(
        {
          durationMonths: Number(customDuration),
          ratePct: Number(customRate) || 0,
          actorUserId,
          active: false,
        },
        {
          onSuccess: (newPlan) => submitContract(newPlan.id),
          onError: (e) => setError(e instanceof Error ? e.message : "تعذّر إنشاء الخطة المخصصة"),
        },
      );
      return;
    }
    if (!planId) {
      setError("اختر خطة تقسيط");
      return;
    }
    submitContract(planId);
  }

  return (
    <div className="flex min-h-screen bg-background">
      <AppSidebar session={session} />
      <main className="flex-1 mx-auto max-w-5xl px-4 py-8">
        <h1 className="text-2xl font-bold text-foreground">بيع بالتقسيط جديد</h1>
        <DraftBanner
          show={hadDraft && cart.length > 0}
          onReset={() => {
            forgetDraft("installment");
            setHadDraft(false);
            setCustomerId("");
            setCart([]);
            setDownPayment("0");
            setPlanId("");
            setCustomPlan(false);
            setCustomDuration("12");
            setCustomRate("0");
            setContractDate("");
            setSelectedPartnerIds([]);
            setPartnerSplits({});
            setPartnerProfitShares({});
            setOfflineNewCustomer(null);
          }}
        />
        <p className="mt-1 text-sm text-muted-foreground">
          لازم عميل مسجّل. تختار الجهاز بسعره النقدي، وسعر التقسيط بيتحسب تلقائيًا بعد اختيار الخطة
          والفايدة تحت.
        </p>

        <div className="mt-4">
          <label className="block max-w-sm space-y-1">
            <span className="text-xs font-medium text-foreground">العميل *</span>
            <SearchPicker
              items={customers.map((c) => ({ id: c.id, label: `${c.name} (${c.code})` }))}
              value={customerId}
              onChange={setCustomerId}
              placeholder="بحث باسم العميل..."
              extraAction={{
                label: "+ إضافة عميل جديد",
                onSelect: () => {
                  setShowNewCustomerForm(true);
                  setCustomerId("");
                },
              }}
            />
          </label>

          {customer && exposure > 0 && (
            <p className="mt-3 text-sm text-muted-foreground">
              مديونية العميل الحالية:{" "}
              <span className="font-bold text-warning" dir="ltr">
                {exposure.toLocaleString("ar-EG")} ج.م
              </span>
            </p>
          )}

          {showNewCustomerForm && (
            <div className="mt-3 max-w-xl space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-3">
              <p className="text-xs font-bold text-foreground">
                عميل جديد — هيتضاف لقائمة العملاء ويتسجل عليه العقد ده فورًا
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-foreground">الاسم *</span>
                  <input
                    value={newCustomerName}
                    onChange={(e) => setNewCustomerName(e.target.value)}
                    className="form-input"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-foreground">العنوان *</span>
                  <input
                    value={newCustomerAddress}
                    onChange={(e) => setNewCustomerAddress(e.target.value)}
                    className="form-input"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-foreground">الهاتف (اختياري)</span>
                  <input
                    value={newCustomerPhone}
                    onChange={(e) => setNewCustomerPhone(e.target.value)}
                    className="form-input"
                    dir="ltr"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-foreground">ملاحظات (اختياري)</span>
                  <input
                    value={newCustomerNotes}
                    onChange={(e) => setNewCustomerNotes(e.target.value)}
                    className="form-input"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-foreground">الدفتر (اختياري)</span>
                  <input
                    value={newCustomerLedgerBook}
                    onChange={(e) => setNewCustomerLedgerBook(e.target.value)}
                    placeholder="نص حر — مثلًا: دفتر 3"
                    className="form-input"
                  />
                </label>
              </div>
              {newCustomerError && <p className="text-sm text-destructive">{newCustomerError}</p>}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleCreateNewCustomer()}
                  disabled={createCustomerMutation.isPending}
                  className="rounded-md bg-primary px-4 py-2 text-xs font-bold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {createCustomerMutation.isPending ? "جارٍ الإنشاء..." : "إنشاء واستخدام"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowNewCustomerForm(false);
                    setNewCustomerError(null);
                  }}
                  className="rounded-md border border-input px-4 py-2 text-xs font-medium text-foreground hover:bg-accent"
                >
                  إلغاء
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="mt-6 rounded-xl border border-border bg-card p-5 shadow-sm">
          <h2 className="text-sm font-bold text-foreground">إضافة صنف (بسعره النقدي)</h2>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-5">
            <label className="block space-y-1 sm:col-span-2">
              <span className="text-xs font-medium text-foreground">الجهاز</span>
              <SearchPicker
                items={products.map((p) => ({ id: p.id, label: p.name }))}
                value={selectedProductId}
                onChange={(id) => {
                  setSelectedProductId(id);
                  setSelectedSerialId("");
                  const product = products.find((p) => p.id === id);
                  setUnitPriceOverride(product ? String(product.cash_price) : "");
                }}
                placeholder="بحث باسم الجهاز..."
                extraAction={{
                  label: "+ إضافة جهاز جديد",
                  onSelect: () => {
                    setShowNewProductForm(true);
                    setSelectedProductId("");
                  },
                }}
              />
            </label>

            {selectedProduct?.serial_required ? (
              <label className="block space-y-1">
                <span className="text-xs font-medium text-foreground">السيريال</span>
                <select
                  value={selectedSerialId}
                  onChange={(e) => setSelectedSerialId(e.target.value)}
                  className="form-input"
                >
                  <option value="">اختر سيريال</option>
                  {usableSerials.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.serial_number}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="block space-y-1">
                <span className="text-xs font-medium text-foreground">الكمية</span>
                <input
                  type="number"
                  min="1"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="form-input"
                  dir="ltr"
                />
              </label>
            )}

            <label className="block space-y-1">
              <span className="text-xs font-medium text-foreground">السعر النقدي</span>
              <input
                type="number"
                min="0"
                value={unitPriceOverride}
                onChange={(e) => setUnitPriceOverride(e.target.value)}
                placeholder={selectedProduct ? String(selectedProduct.cash_price) : ""}
                className="form-input"
                dir="ltr"
              />
            </label>

            <div className="flex items-end">
              <button
                onClick={addLine}
                type="button"
                className="w-full rounded-md border border-input px-4 py-2 text-sm font-medium text-foreground hover:bg-accent"
              >
                + أضف للعقد
              </button>
            </div>
          </div>

          {showNewProductForm && (
            <div className="mt-3 space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-3">
              <p className="text-xs font-bold text-foreground">
                جهاز جديد — هيتضاف لقائمة الأجهزة ويتسجل عليه الكمية دي فورًا جاهزة للبيع
              </p>
              <p className="text-xs text-muted-foreground">
                حط سعره النقدي (لو كنت هتبيعه كاش) — سعر التقسيط بيتحسب تلقائيًا بعد كده من السعر ده
                + الخطة والفايدة اللي هتختارها تحت، ومش محتاج تحدده بنفسك.
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-foreground">الاسم *</span>
                  <input
                    value={newProductName}
                    onChange={(e) => setNewProductName(e.target.value)}
                    className="form-input"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-foreground">تكلفته (بكام جابه) *</span>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={newProductCost}
                    onChange={(e) => setNewProductCost(e.target.value)}
                    className="form-input"
                    dir="ltr"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-foreground">السعر النقدي *</span>
                  <input
                    type="number"
                    min="0"
                    value={newProductPrice}
                    onChange={(e) => setNewProductPrice(e.target.value)}
                    className="form-input"
                    dir="ltr"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-foreground">الكمية معاه *</span>
                  <input
                    type="number"
                    min="1"
                    value={newProductQty}
                    onChange={(e) => setNewProductQty(e.target.value)}
                    className="form-input"
                    dir="ltr"
                  />
                </label>
              </div>
              {newProductError && <p className="text-sm text-destructive">{newProductError}</p>}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleCreateNewProduct()}
                  disabled={createProductMutation.isPending || receiveStockMutation.isPending}
                  className="rounded-md bg-primary px-4 py-2 text-xs font-bold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {createProductMutation.isPending || receiveStockMutation.isPending
                    ? "جارٍ الإنشاء..."
                    : "إنشاء واستخدام"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowNewProductForm(false);
                    setNewProductError(null);
                  }}
                  className="rounded-md border border-input px-4 py-2 text-xs font-medium text-foreground hover:bg-accent"
                >
                  إلغاء
                </button>
              </div>
            </div>
          )}

          <p className="mt-2 text-xs text-muted-foreground">
            السعر النقدي المسجّل على الجهاز معروض كمبدئي — تقدر تغيّره براحتك وقت البيع، وسعر
            التقسيط هيتحسب منه تلقائيًا بعد اختيار الخطة تحت.
          </p>
        </div>

        {error && <p className="mt-3 text-sm text-destructive">{error}</p>}

        <div className="mt-6 max-h-[26rem] overflow-y-auto overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-right text-sm">
            <thead className="sticky top-0 z-10 border-b border-border bg-card text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">الصنف</th>
                <th className="px-4 py-3 font-medium">السيريال</th>
                <th className="px-4 py-3 font-medium">الكمية</th>
                <th className="px-4 py-3 font-medium">السعر</th>
                <th className="px-4 py-3 font-medium">الإجمالي</th>
                <th className="px-4 py-3 font-medium"></th>
              </tr>
            </thead>
            <tbody>
              {cart.map((line, i) => (
                <tr key={i} className="border-b border-border last:border-0">
                  <td className="px-4 py-3 font-medium text-foreground">{line.product_name}</td>
                  <td className="px-4 py-3 text-muted-foreground" dir="ltr">
                    {line.serial_number ?? "—"}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground" dir="ltr">
                    {line.quantity}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground" dir="ltr">
                    {line.unit_price.toLocaleString("ar-EG")}
                  </td>
                  <td className="px-4 py-3 font-medium text-foreground" dir="ltr">
                    {(line.unit_price * line.quantity).toLocaleString("ar-EG")}
                  </td>
                  <td className="px-4 py-3 text-left">
                    <button
                      onClick={() => removeLine(i)}
                      className="text-xs font-medium text-destructive hover:underline"
                    >
                      حذف
                    </button>
                  </td>
                </tr>
              ))}
              {cart.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">
                    العقد فاضي — أضف صنف من فوق.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-foreground">
              المقدّم (اختياري — سيبه صفر لو مفيش مقدّم، الحد المقترح{" "}
              {minDownPayment.toLocaleString("ar-EG")} ج.م — {settings.min_down_payment_pct}%)
            </span>
            <input
              type="number"
              min="0"
              value={downPayment}
              onChange={(e) => setDownPayment(e.target.value)}
              className="form-input"
              dir="ltr"
            />
            {downPaymentNum > 0 && cashSubtotal > 0 && (
              <p className="text-[11px] text-muted-foreground">
                ده بيساوي{" "}
                <span className="font-bold text-foreground">
                  {((downPaymentNum / cashSubtotal) * 100).toFixed(1)}%
                </span>{" "}
                من قيمة الصفقة ({cashSubtotal.toLocaleString("ar-EG")} ج.م).
              </p>
            )}
          </label>
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-foreground">خطة التقسيط *</span>
              <button
                type="button"
                onClick={() => setCustomPlan((v) => !v)}
                className="text-xs font-medium text-primary hover:underline"
              >
                {customPlan ? "استخدام خطة من الإعدادات" : "خطة مخصصة لهذه الصفقة"}
              </button>
            </div>
            {customPlan ? (
              <div className="flex gap-2">
                <input
                  type="number"
                  min="1"
                  placeholder="المدة (شهر)"
                  value={customDuration}
                  onChange={(e) => setCustomDuration(e.target.value)}
                  className="form-input"
                  dir="ltr"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="نسبة التمويل %"
                  value={customRate}
                  onChange={(e) => setCustomRate(e.target.value)}
                  className="form-input"
                  dir="ltr"
                />
              </div>
            ) : (
              <select
                value={planId}
                onChange={(e) => setPlanId(e.target.value)}
                className="form-input"
              >
                <option value="">اختر خطة</option>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.duration_months} شهر — {p.rate_pct}%
                  </option>
                ))}
              </select>
            )}
            {preview && plan && cashSubtotal > 0 && (
              <p className="rounded-md bg-primary/10 px-2 py-1.5 text-xs font-bold text-primary">
                كده سعر الصفقة قسط بقى{" "}
                <span dir="ltr">{preview.totalAmount.toLocaleString("ar-EG")} ج.م</span> بدل{" "}
                <span dir="ltr">{cashSubtotal.toLocaleString("ar-EG")} ج.م</span> كاش.
              </p>
            )}
          </div>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-foreground">
              تاريخ العقد (سيبه فاضي لو دلوقتي)
            </span>
            <DateInput value={contractDate} onChange={(v) => setContractDate(v)} />
          </label>
        </div>

        {preview && plan && (
          <div className="mt-6 rounded-xl border border-border bg-card p-5 shadow-sm">
            <h2 className="text-sm font-bold text-foreground">معاينة الجدول</h2>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="قيمة البضاعة" value={cashSubtotal} />
              <Stat label="الأصل بعد المقدّم" value={principal} />
              <Stat label="مبلغ التمويل" value={preview.financeAmount} />
              <Stat label="الإجمالي المستحق" value={preview.totalAmount} />
            </div>
            <div className="mt-4 max-h-[26rem] overflow-y-auto overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-right text-sm">
                <thead className="sticky top-0 z-10 border-b border-border bg-card text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">القسط</th>
                    <th className="px-4 py-2 font-medium">تاريخ الاستحقاق</th>
                    <th className="px-4 py-2 font-medium">المبلغ</th>
                  </tr>
                </thead>
                <tbody>
                  {schedulePreview.map((line) => (
                    <tr key={line.seq} className="border-b border-border last:border-0">
                      <td className="px-4 py-2 text-muted-foreground" dir="ltr">
                        {line.seq}
                      </td>
                      <td className="px-4 py-2 text-muted-foreground" dir="ltr">
                        {new Date(line.due_date).toLocaleDateString("ar-EG")}
                      </td>
                      <td className="px-4 py-2 font-medium text-foreground" dir="ltr">
                        {line.amount.toLocaleString("ar-EG")} ج.م
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {cart.length > 0 && activePartners.length > 0 && !capitalPool && (
          <PartnerDealPicker
            partners={activePartners}
            purchases={allPurchases}
            selectedIds={selectedPartnerIds}
            onSelectedIdsChange={setSelectedPartnerIds}
            splits={partnerSplits}
            onSplitsChange={setPartnerSplits}
            profitShares={partnerProfitShares}
            onProfitSharesChange={setPartnerProfitShares}
            cashSubtotal={cashSubtotal}
            cost={cartCost}
            financeAmount={preview?.financeAmount ?? 0}
            {...(singleProductId ? { productId: singleProductId } : {})}
          />
        )}

        <button
          onClick={handleConfirm}
          disabled={
            cart.length === 0 || createContractMutation.isPending || createPlanMutation.isPending
          }
          className="mt-6 rounded-md bg-primary px-6 py-3 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {createContractMutation.isPending || createPlanMutation.isPending
            ? "جارٍ الحفظ..."
            : "تأكيد عقد التقسيط"}
        </button>
      </main>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm font-bold text-foreground" dir="ltr">
        {value.toLocaleString("ar-EG")} ج.م
      </p>
    </div>
  );
}
