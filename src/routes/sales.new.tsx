import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { reservedQty } from "@/lib/customer-account";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { AppSidebar } from "@/components/AppSidebar";
import { DateInput } from "@/components/ui/DateInput";
import { PartnerDealPicker } from "@/components/ui/PartnerDealPicker";
import { DeferredPaymentPanel } from "@/components/DeferredPaymentPanel";
import { saveInstallmentHandoff } from "@/lib/sale-handoff";
import { SearchPicker } from "@/components/ui/SearchPicker";
import { subscribeData } from "@/lib/data-store";
import {
  computePartnerDealPreview,
  computeProductStock,
  dateInputToTimestamp,
  settlePartnersForDeal,
  useCreateCustomer,
  useCreateProduct,
  useCreateSale,
  useCurrentTenantSettings,
  useCustomers,
  useInventoryMovements,
  usePartners,
  useProductSerials,
  useProducts,
  usePurchases,
  useReceiveStock,
  useProductUnits,
  useInstallmentPlans,
  useCreateInstallmentPlan,
  useCreateInstallmentContract,
  useReservations,
  isOfflineNow,
  queueOfflineProduct,
  queueOfflineSale,
} from "@/lib/supabase-queries";
import { pendingStockEffects, useOutbox } from "@/lib/outbox";
import { useRequireSession } from "@/hooks/use-session";
import { forgetDraft, hasDraft, useDraftField } from "@/hooks/use-remembered-state";
import { DraftBanner } from "@/components/DraftBanner";
import { useTenantFeatures } from "@/hooks/use-tenant-features";
import { unitOptionsFor, unitQtyLabel } from "@/lib/units";
import { useErrorSound } from "@/hooks/use-error-sound";
import { playSound } from "@/lib/sounds";

export const Route = createFileRoute("/sales/new")({
  component: NewSalePage,
});

type CartLine = {
  product_id: string;
  serial_id?: string;
  quantity: number;
  // Snapshot for display only — createSale re-resolves everything from the store.
  product_name: string;
  serial_number?: string;
  unit_price: number;
  /** بند 89 — اتباع بالدستة: «5 دستة»، و`quantity` بالقطعة. */
  unit_name?: string;
  unit_qty?: number;
};

function NewSalePage() {
  const session = useRequireSession();
  const queryClient = useQueryClient();
  const outbox = useOutbox(session?.tenant_id);
  const navigate = useNavigate();
  const [, forceRerender] = useState(0);
  const [customerId, setCustomerId] = useDraftField("cash", "customerId", "");
  const [cart, setCart] = useDraftField<CartLine[]>("cash", "cart", []);
  const [selectedProductId, setSelectedProductId] = useState("");
  const [selectedSerialId, setSelectedSerialId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [selectedUnitId, setSelectedUnitId] = useState(""); // بند 89 — "" = القطعة
  const [unitPriceOverride, setUnitPriceOverride] = useState("");
  const [discountPct, setDiscountPct] = useDraftField("cash", "discountPct", "0");
  const [returnWindowDays, setReturnWindowDays] = useDraftField("cash", "returnWindowDays", "");
  const [saleDate, setSaleDate] = useDraftField("cash", "saleDate", "");
  const [error, setError] = useState<string | null>(null);
  // بند 99 — كان فيه فاتورة متسابة لما الصفحة فتحت؟
  const [hadDraft, setHadDraft] = useState(() => hasDraft("cash"));
  const [selectedPartnerIds, setSelectedPartnerIds] = useDraftField<string[]>(
    "cash",
    "selectedPartnerIds",
    [],
  );
  const [partnerSplits, setPartnerSplits] = useDraftField<Record<string, string>>(
    "cash",
    "partnerSplits",
    {},
  );
  const [partnerProfitShares, setPartnerProfitShares] = useDraftField<Record<string, string>>(
    "cash",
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

  const [showNewProductForm, setShowNewProductForm] = useState(false);
  const [newProductName, setNewProductName] = useState("");
  const [newProductCost, setNewProductCost] = useState("");
  const [newProductPrice, setNewProductPrice] = useState("");
  const [newProductQty, setNewProductQty] = useState("1");
  const [newProductError, setNewProductError] = useState<string | null>(null);
  useErrorSound(error, newCustomerError, newProductError);

  useEffect(() => subscribeData(() => forceRerender((n) => n + 1)), []);

  const { data: settings } = useCurrentTenantSettings(session?.tenant_id);
  const { data: allCustomers = [] } = useCustomers(session?.tenant_id);
  const { data: allProducts = [] } = useProducts(session?.tenant_id);
  const { data: allSerials = [] } = useProductSerials(session?.tenant_id);
  const { data: allMovements = [] } = useInventoryMovements(session?.tenant_id);
  const { data: allPartners = [] } = usePartners(session?.tenant_id);
  const { data: allPurchases = [] } = usePurchases(session?.tenant_id);
  const createSaleMutation = useCreateSale(session?.tenant_id);
  const createCustomerMutation = useCreateCustomer(session?.tenant_id);
  const createProductMutation = useCreateProduct(session?.tenant_id);
  const receiveStockMutation = useReceiveStock(session?.tenant_id);
  const features = useTenantFeatures(session?.tenant_id);
  // بند 93 — المحجوز للعرايس مش متاح للبيع (في محل الحساب الجاري بس).
  const reservationsOn = useTenantFeatures(session?.tenant_id).customer_accounts_enabled;
  const { data: allReservations = [] } = useReservations(session?.tenant_id, reservationsOn);
  const goodsEnabled = features.goods_enabled;
  // بند 91 — نص دلوقتي والباقي في ميعاد؛ بند 92 — رأس مال واحد = البيع من غير اختيار شريك.
  const deferredEnabled = features.deferred_cash_enabled;
  const capitalPool = features.partners_mode === "capital_pool";
  const [paidNow, setPaidNow] = useDraftField("cash", "paidNow", "");
  const { data: allPlans = [] } = useInstallmentPlans(session?.tenant_id);
  const createPlanMutation = useCreateInstallmentPlan(session?.tenant_id);
  const createContractMutation = useCreateInstallmentContract(session?.tenant_id);
  const { data: allUnits = [] } = useProductUnits(session?.tenant_id, goodsEnabled);

  if (!session) return null;
  const actorUserId = session.user_id;
  const employeeDiscountLimitPct = settings?.employee_discount_limit_pct ?? 5;

  const customers = allCustomers.filter((c) => c.status === "active");
  const products = allProducts.filter((p) => p.active);
  const selectedProduct = products.find((p) => p.id === selectedProductId);
  const availableSerials = selectedProduct?.serial_required
    ? allSerials.filter((s) => s.product_id === selectedProduct.id && s.status === "available")
    : [];
  const cartedSerialIds = new Set(cart.map((l) => l.serial_id).filter(Boolean));
  // بند 95 — اللي العمليات المستنية (من غير نت) حجزته متتعرضش تاني.
  const pendingFx = pendingStockEffects(outbox);
  const usableSerials = availableSerials.filter(
    (s) => !cartedSerialIds.has(s.id) && !pendingFx.serialIds.has(s.id),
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
  // بند 89 — وحدات الصنف (قطعة + دستة...)؛ صنف من غير وحدات = وحدة واحدة ومفيش اختيار.
  const unitOptions = goodsEnabled ? unitOptionsFor(selectedProduct, allUnits) : [];
  const selectedUnit = unitOptions.find((u) => u.id === selectedUnitId);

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
      const factor = selectedUnit?.factor ?? 1;
      const pieces = qty * factor;
      if (qty <= 0 || !Number.isInteger(pieces) || pieces > remainingStock) {
        setError(`كمية غير صحيحة (متاح ${remainingStock}${factor > 1 ? " قطعة" : ""})`);
        return;
      }
      setCart((prev) => [
        ...prev,
        {
          product_id: selectedProduct.id,
          product_name: selectedProduct.name,
          quantity: pieces,
          unit_price: factor > 1 ? unitPrice / factor : unitPrice,
          ...(factor > 1 && selectedUnit && { unit_name: selectedUnit.name, unit_qty: qty }),
        },
      ]);
      setQuantity("1");
      setSelectedUnitId("");
    }
    playSound("tap");
    setSelectedProductId("");
    setUnitPriceOverride("");
  }

  function removeLine(index: number) {
    setCart((prev) => prev.filter((_, i) => i !== index));
  }

  // إنشاء عميل جديد من جوّه شاشة البيع نفسها — لعميل جاي "من بره" مش مسجّل عندنا، بدل ما
  // البائع يضطر يسيب البيع ويروح صفحة العملاء الأول. نفس مبدأ الحد الأدنى المطلوب (الاسم
  // والعنوان بس)، والعميل الجديد ده بيظهر عادي بعد كده في صفحة /customers.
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

  // إنشاء جهاز جديد من جوّه شاشة البيع نفسها — لعميل جاي بجهازه هو (مش من مخزون المحل)
  // وعايز يبيعه فورًا. بيتسجل بالكمية بس (بدون سيريال، زي أي إضافة سريعة تانية في المشروع)،
  // والكمية المدخلة بتتسجل فورًا كمخزون افتتاحي عشان تبقى متاحة للبيع على طول في نفس
  // الفاتورة، والجهاز الجديد ده بيظهر عادي بعد كده في صفحة /products.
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

  // بنفس حساب السيرفر: سطر بالدستة بيتقرّب لقرش (بند 89)، والباقي زي ما هو
  const subtotal = cart.reduce(
    (sum, l) =>
      sum +
      (l.unit_name ? Math.round(l.unit_price * l.quantity * 100) / 100 : l.unit_price * l.quantity),
    0,
  );
  const discount = Math.round(subtotal * ((Number(discountPct) || 0) / 100) * 100) / 100;
  const total = subtotal - discount;
  const cartCost = cart.reduce((sum, l) => {
    const product = allProducts.find((p) => p.id === l.product_id);
    return sum + (product?.cost_price ?? 0) * l.quantity;
  }, 0);
  const distinctProductIds = new Set(cart.map((l) => l.product_id));
  const singleProductId = distinctProductIds.size === 1 ? cart[0]?.product_id : undefined;
  const activePartners = allPartners.filter((p) => p.active);

  const paidNum = paidNow.trim() === "" ? null : Number(paidNow);
  const isPartial = deferredEnabled && paidNum !== null && paidNum < total;
  const overpaid = deferredEnabled && paidNum !== null && paidNum > total;

  function cartItemsForContract() {
    return cart.map((l) => ({
      product_id: l.product_id,
      quantity: l.quantity,
      unit_price: l.unit_price,
      ...(l.serial_id && { serial_id: l.serial_id }),
    }));
  }

  // «قسّط الباقي»: نفس السلة والعميل، والمدفوع بيبقى المقدّم في شاشة التقسيط.
  function handleInstallRest() {
    if (!customerId || paidNum === null) return;
    saveInstallmentHandoff({
      customerId,
      downPayment: paidNum,
      items: cart.map((l) => ({
        product_id: l.product_id,
        product_name: l.product_name,
        quantity: l.quantity,
        unit_price: l.unit_price,
        ...(l.serial_id && { serial_id: l.serial_id }),
        ...(l.serial_number && { serial_number: l.serial_number }),
      })),
    });
    forgetDraft("cash");
    void navigate({ to: "/sales/new-installment" });
  }

  // «الباقي يوم …»: عقد بقسط واحد 0% في اليوم ده — من غير فايدة ولا معادلة جديدة.
  async function handlePayOnDate(date: string) {
    setError(null);
    if (!customerId || paidNum === null) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setError("الباقي بميعاد محتاج نت دلوقتي — أو قسّط الباقي");
      return;
    }
    try {
      const existing = allPlans.find(
        (p) => p.active && p.duration_months === 1 && Number(p.rate_pct) === 0,
      );
      const plan =
        existing ??
        (await createPlanMutation.mutateAsync({ durationMonths: 1, ratePct: 0, actorUserId }));
      const result = await createContractMutation.mutateAsync({
        input: {
          customer_id: customerId,
          items: cartItemsForContract(),
          down_payment: paidNum,
          plan_id: plan.id,
          first_due_date: dateInputToTimestamp(date),
        },
        actorUserId,
        ...(saleDate && { createdAt: dateInputToTimestamp(saleDate) }),
      });
      playSound("success");
      forgetDraft("cash");
      if (result.queued) {
        void navigate({ to: "/dashboard" });
        return;
      }
      void navigate({ to: "/contracts/$id", params: { id: result.contract.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : "حدث خطأ");
    }
  }

  function partnerSettlements() {
    return selectedPartnerIds.map((partnerId) => {
      const partner = activePartners.find((p) => p.id === partnerId);
      const splitPct = Number(partnerSplits[partnerId]) || 0;
      const profitSharePct =
        Number(partnerProfitShares[partnerId] ?? partner?.profit_share_pct) || 0;
      const preview = computePartnerDealPreview(subtotal, cartCost, splitPct, profitSharePct);
      return {
        partnerId,
        ...(singleProductId ? { productId: singleProductId } : {}),
        costRecovered: preview.costRecovered,
        profitAmount: preview.profitAmount,
        dealValue: subtotal,
        splitPct,
        profitSharePct,
      };
    });
  }

  function handleConfirm() {
    setError(null);
    if (isPartial || overpaid) return;
    const saleArgs = {
      input: {
        customer_id: customerId || null,
        items: cart.map((l) => ({
          product_id: l.product_id,
          quantity: l.quantity,
          unit_price: l.unit_price,
          ...(l.serial_id && { serial_id: l.serial_id }),
          ...(l.unit_name && l.unit_qty && { unit_name: l.unit_name, unit_qty: l.unit_qty }),
        })),
        discount_pct: Number(discountPct) || 0,
        ...(returnWindowDays && { return_window_days: Number(returnWindowDays) }),
      },
      actorUserId,
      employeeDiscountLimitPct,
      ...(saleDate && { createdAt: dateInputToTimestamp(saleDate) }),
    };
    // بند 95 — من غير نت: الفاتورة بتتحفظ على الجهاز وتتبعت لوحدها أول ما النت يرجع.
    if (isOfflineNow() && session) {
      const settlements = partnerSettlements();
      void queueOfflineSale(
        session.tenant_id,
        saleArgs,
        settlements.length > 0 ? settlements : null,
      )
        .then(() => {
          playSound("done");
          toast.success(
            "اتحفظت كفاتورة مؤقتة على الجهاز — هتتبعت لوحدها وتاخد رقمها الحقيقي أول ما النت يرجع",
          );
          setCart([]);
          setPaidNow("");
          setSelectedPartnerIds([]);
        })
        .catch((e: unknown) => setError(e instanceof Error ? e.message : "حدث خطأ"));
      return;
    }
    createSaleMutation.mutate(saleArgs, {
      onSuccess: (sale) => {
        playSound("success");
        if (selectedPartnerIds.length > 0 && session) {
          void settlePartnersForDeal(
            session.tenant_id,
            actorUserId,
            sale.invoice_number,
            sale.id,
            undefined,
            partnerSettlements(),
          ).then(() =>
            queryClient.invalidateQueries({
              queryKey: ["partner_transactions", session.tenant_id],
            }),
          );
        }
        forgetDraft("cash");
        void navigate({ to: "/sales/$id", params: { id: sale.id } });
      },
      onError: (e) => setError(e instanceof Error ? e.message : "حدث خطأ"),
    });
  }

  return (
    <div className="flex min-h-screen bg-background">
      <AppSidebar session={session} />
      <main className="flex-1 mx-auto max-w-5xl px-4 py-8">
        <h1 className="text-2xl font-bold text-foreground">بيع نقدي جديد</h1>
        <DraftBanner
          show={hadDraft && cart.length > 0}
          onReset={() => {
            forgetDraft("cash");
            setHadDraft(false);
            setCustomerId("");
            setCart([]);
            setDiscountPct("0");
            setReturnWindowDays("");
            setSaleDate("");
            setSelectedPartnerIds([]);
            setPartnerSplits({});
            setPartnerProfitShares({});
            setPaidNow("");
          }}
        />

        <div className="mt-4">
          <label className="block max-w-sm space-y-1">
            <span className="text-xs font-medium text-foreground">العميل</span>
            <SearchPicker
              items={customers.map((c) => ({ id: c.id, label: `${c.name} (${c.code})` }))}
              value={customerId}
              onChange={setCustomerId}
              emptyLabel="عميل نقدي"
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

          {showNewCustomerForm && (
            <div className="mt-3 max-w-xl space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-3">
              <p className="text-xs font-bold text-foreground">
                عميل جديد — هيتضاف لقائمة العملاء ويتسجل عليه البيع ده فورًا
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
          <h2 className="text-sm font-bold text-foreground">إضافة صنف</h2>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-5">
            <label className="block space-y-1 sm:col-span-2">
              <span className="text-xs font-medium text-foreground">الجهاز</span>
              <SearchPicker
                items={products.map((p) => ({ id: p.id, label: p.name }))}
                value={selectedProductId}
                onChange={(id) => {
                  setSelectedProductId(id);
                  setSelectedSerialId("");
                  setSelectedUnitId("");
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
                <div className="flex gap-1">
                  <input
                    type="number"
                    min="1"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    className="form-input"
                    dir="ltr"
                  />
                  {unitOptions.length > 1 && (
                    <select
                      value={selectedUnitId}
                      onChange={(e) => {
                        setSelectedUnitId(e.target.value);
                        const u = unitOptions.find((o) => o.id === e.target.value);
                        if (u) setUnitPriceOverride(String(u.cashPrice));
                      }}
                      className="form-input w-auto"
                      aria-label="الوحدة"
                    >
                      {unitOptions.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                          {u.factor > 1 ? ` (${u.factor})` : ""}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </label>
            )}

            <label className="block space-y-1">
              <span className="text-xs font-medium text-foreground">سعر البيع</span>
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
                + أضف للفاتورة
              </button>
            </div>
          </div>

          {showNewProductForm && (
            <div className="mt-3 space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-3">
              <p className="text-xs font-bold text-foreground">
                جهاز جديد — هيتضاف لقائمة الأجهزة ويتسجل عليه الكمية دي فورًا جاهزة للبيع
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
                  <span className="text-xs font-medium text-foreground">سعر البيع *</span>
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
            السعر الأساسي المسجّل على الجهاز معروض كمبدئي — تقدر تغيّره براحتك وقت البيع.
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
                  <td className="px-4 py-3 text-muted-foreground">{unitQtyLabel(line)}</td>
                  <td className="px-4 py-3 text-muted-foreground" dir="ltr">
                    {(line.unit_qty
                      ? Math.round(((line.unit_price * line.quantity) / line.unit_qty) * 100) / 100
                      : line.unit_price
                    ).toLocaleString("ar-EG")}
                  </td>
                  <td className="px-4 py-3 font-medium text-foreground" dir="ltr">
                    {(Math.round(line.unit_price * line.quantity * 100) / 100).toLocaleString(
                      "ar-EG",
                    )}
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
                    الفاتورة فاضية — أضف صنف من فوق.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-6 flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-wrap items-end gap-4">
            <label className="block max-w-xs space-y-1">
              <span className="text-xs font-medium text-foreground">
                نسبة الخصم % (الحد الأقصى {employeeDiscountLimitPct}%)
              </span>
              <input
                type="number"
                min="0"
                max={employeeDiscountLimitPct}
                value={discountPct}
                onChange={(e) => setDiscountPct(e.target.value)}
                className="form-input"
                dir="ltr"
              />
            </label>
            <label className="block max-w-xs space-y-1">
              <span className="text-xs font-medium text-foreground">
                مدة استرجاع/استبدال مخصصة (يوم — اختياري)
              </span>
              <input
                type="number"
                min="0"
                value={returnWindowDays}
                onChange={(e) => setReturnWindowDays(e.target.value)}
                className="form-input"
                dir="ltr"
                placeholder={`افتراضي: ${settings?.return_period_days ?? 14}`}
              />
            </label>
            <label className="block max-w-xs space-y-1">
              <span className="text-xs font-medium text-foreground">
                تاريخ العملية (سيبه فاضي لو دلوقتي)
              </span>
              <DateInput value={saleDate} onChange={(v) => setSaleDate(v)} />
            </label>
          </div>

          <div className="text-left">
            <p className="text-sm text-muted-foreground" dir="ltr">
              الإجمالي قبل الخصم: {subtotal.toLocaleString("ar-EG")} ج.م
            </p>
            <p className="text-sm text-muted-foreground" dir="ltr">
              الخصم: {discount.toLocaleString("ar-EG")} ج.م
            </p>
            <p className="text-xl font-bold text-foreground" dir="ltr">
              الصافي: {total.toLocaleString("ar-EG")} ج.م
            </p>
          </div>
        </div>

        {cart.length > 0 && deferredEnabled && (
          <DeferredPaymentPanel
            total={total}
            paidNow={paidNow}
            onPaidNowChange={setPaidNow}
            hasCustomer={Boolean(customerId)}
            hasDiscount={(Number(discountPct) || 0) > 0}
            saving={createContractMutation.isPending || createPlanMutation.isPending}
            onInstallRest={handleInstallRest}
            onPayOnDate={(d) => void handlePayOnDate(d)}
          />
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
            cashSubtotal={subtotal}
            cost={cartCost}
            {...(singleProductId ? { productId: singleProductId } : {})}
          />
        )}

        <button
          onClick={handleConfirm}
          disabled={cart.length === 0 || createSaleMutation.isPending || isPartial || overpaid}
          className="mt-4 rounded-md bg-primary px-6 py-3 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {createSaleMutation.isPending ? "جارٍ الحفظ..." : "تأكيد البيع"}
        </button>
      </main>
    </div>
  );
}
