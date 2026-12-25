import { createFileRoute, Link } from "@tanstack/react-router";
import { usePermissions } from "@/hooks/use-permissions";
import { useMemo, useEffect, useState, type FormEvent, type ReactNode } from "react";

import { toast } from "sonner";

import { AppSidebar } from "@/components/AppSidebar";
import { MoreRows } from "@/components/ui/MoreRows";
import { useRowWindow } from "@/hooks/use-row-window";
import { computeStockByProduct } from "@/lib/group-rows";
import { GoodsProductForm } from "@/components/GoodsProductForm";
import { GoodsSheetImport } from "@/components/GoodsSheetImport";
import { useTenantFeatures } from "@/hooks/use-tenant-features";
import { playSound } from "@/lib/sounds";
import { subscribeData } from "@/lib/data-store";
import {
  useCreateGoodsProducts,
  useCreateProduct,
  useCurrentTenantSettings,
  useDeleteProduct,
  useInventoryMovements,
  useProductBrands,
  useProductCategories,
  useProductSerials,
  useProducts,
  useReceiveStock,
  useRegisterProductBrand,
  useRegisterProductCategory,
  useUpdateProduct,
} from "@/lib/supabase-queries";
import { useOwnerPasswordConfirm } from "@/hooks/use-owner-password-confirm";
import { useRequireSession } from "@/hooks/use-session";
import { useRememberedState } from "@/hooks/use-remembered-state";
import type { Product } from "@/types";

export const Route = createFileRoute("/products")({
  component: ProductsPage,
});

type FormState = {
  name: string;
  brand: string;
  model: string;
  category: string;
  unit: string;
  cost_price: string;
  cash_price: string;
  min_stock: string;
  max_stock: string;
  warranty_months: string;
  opening_stock: string;
};

const EMPTY_FORM: FormState = {
  name: "",
  brand: "",
  model: "",
  category: "",
  unit: "قطعة",
  cost_price: "",
  cash_price: "",
  min_stock: "0",
  max_stock: "0",
  warranty_months: "",
  opening_stock: "0",
};

function toNumber(value: string): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

const UNIT_OPTIONS = ["قطعة", "دستة", "كرتونة", "طقم", "زوج"];

function ProductsPage() {
  const session = useRequireSession();
  const { canEditDelete } = usePermissions(session); // بند 87
  const [, forceRerender] = useState(0);
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [openingSerials, setOpeningSerials] = useState<string[]>([""]);
  const [formError, setFormError] = useState<string | null>(null);
  const [addingCategory, setAddingCategory] = useState(false);
  const [addingBrand, setAddingBrand] = useState(false);
  const [customUnit, setCustomUnit] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const { requestConfirm, dialog: passwordDialog } = useOwnerPasswordConfirm();

  useEffect(() => subscribeData(() => forceRerender((n) => n + 1)), []);

  const { data: products = [], isLoading } = useProducts(session?.tenant_id);
  const { data: allCategories = [] } = useProductCategories(session?.tenant_id);
  const { data: allBrands = [] } = useProductBrands(session?.tenant_id);
  const { data: allSerials = [] } = useProductSerials(session?.tenant_id);
  const { data: allMovements = [] } = useInventoryMovements(session?.tenant_id);
  const createProductMutation = useCreateProduct(session?.tenant_id);
  const updateProductMutation = useUpdateProduct(session?.tenant_id);
  const registerBrandMutation = useRegisterProductBrand(session?.tenant_id);
  const registerCategoryMutation = useRegisterProductCategory(session?.tenant_id);
  const receiveStockMutation = useReceiveStock(session?.tenant_id);
  const deleteProductMutation = useDeleteProduct(session?.tenant_id);
  // بند 86 — الأدوات المنزلية: كله ورا مفتاح المحل؛ مقفول = الصفحة زي ما هي بالحرف.
  const { goods_enabled: goodsEnabled } = useTenantFeatures(session?.tenant_id);
  const { data: tenantSettings } = useCurrentTenantSettings(session?.tenant_id);
  const createGoodsMutation = useCreateGoodsProducts(session?.tenant_id);
  const [goodsFormOpen, setGoodsFormOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false); // بند 88 — رفع شيت إكسيل
  const [kindFilter, setKindFilter] = useRememberedState<"all" | "device" | "goods">(
    "products:kind",
    "all",
  );

  // بند 100 — رصيد كل الأصناف في لفة واحدة (كان كل صنف بيلف على كل حركات المخزون مع كل رسم).
  const stockBy = useMemo(
    () => computeStockByProduct(products, allSerials, allMovements),
    [products, allSerials, allMovements],
  );
  const shownProducts =
    goodsEnabled && kindFilter !== "all"
      ? products.filter((p) => (p.kind ?? "device") === kindFilter)
      : products;
  const { visible: visibleProducts, more } = useRowWindow(shownProducts);

  if (!session) return null;
  // Extracted so nested closures below see a plain `string`, not the `Session | null` union
  // TypeScript falls back to for a captured outer variable inside a function body.
  const actorUserId = session.user_id;

  const categories = allCategories.filter((c) => c.active);
  const brands = allBrands.filter((b) => b.active);

  function startCreate() {
    setForm(EMPTY_FORM);
    setOpeningSerials([""]);
    setFormError(null);
    setAddingCategory(categories.length === 0);
    setAddingBrand(brands.length === 0);
    setCustomUnit(false);
    setEditingId("new");
  }

  function startEdit(product: Product) {
    setForm({
      name: product.name,
      brand: product.brand ?? "",
      model: product.model ?? "",
      category: product.category ?? "",
      unit: product.unit,
      cost_price: String(product.cost_price),
      cash_price: String(product.cash_price),
      min_stock: String(product.min_stock),
      max_stock: String(product.max_stock),
      warranty_months: product.warranty_months ? String(product.warranty_months) : "",
      opening_stock: "0",
    });
    setFormError(null);
    setAddingCategory(
      categories.length === 0 || !categories.some((c) => c.name === product.category),
    );
    setAddingBrand(brands.length === 0 || !brands.some((b) => b.name === product.brand));
    setCustomUnit(!UNIT_OPTIONS.includes(product.unit));
    setEditingId(product.id);
  }

  async function handleDelete(product: Product) {
    setDeleteError(null);
    if (
      !window.confirm(
        `حذف "${product.name}" نهائيًا؟ عمليات البيع القديمة اللي فيها الجهاز ده هتفضل محفوظة زي ما هي، بس سجل السيريالات/حركة المخزون بتاعته هيتمسح مع الجهاز.`,
      )
    ) {
      return;
    }
    const confirmed = await requestConfirm();
    if (!confirmed) return;
    try {
      await deleteProductMutation.mutateAsync({ id: product.id, actorUserId });
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : "حدث خطأ أثناء الحذف");
    }
  }

  function onOpeningStockChange(value: string) {
    setForm({ ...form, opening_stock: value });
    const n = Math.max(0, Number(value) || 0);
    setOpeningSerials((prev) => {
      const next = [...prev];
      while (next.length < n) next.push("");
      return next.slice(0, Math.max(n, 1));
    });
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    try {
      if (form.brand.trim()) {
        await registerBrandMutation.mutateAsync({ name: form.brand.trim(), actorUserId });
      }
      if (form.category.trim()) {
        await registerCategoryMutation.mutateAsync({ name: form.category.trim(), actorUserId });
      }
      const payload = {
        name: form.name.trim(),
        ...(form.brand.trim() && { brand: form.brand.trim() }),
        ...(form.model.trim() && { model: form.model.trim() }),
        ...(form.category.trim() && { category: form.category.trim() }),
        unit: form.unit.trim() || "قطعة",
        cost_price: toNumber(form.cost_price),
        cash_price: toNumber(form.cash_price),
        // مفيش سعر تقسيط منفصل بيتحدد هنا (اتلغى المفهوم من النظام كله) — سعر التقسيط دايمًا
        // بيتشتق وقت البيع من السعر النقدي + خطة/فايدة التقسيط المختارة. العمود لسه موجود في
        // القاعدة لأسباب تاريخية بس، فبيتزرع بنفس قيمة السعر النقدي عشان يفضل متّسق.
        installment_price: toNumber(form.cash_price),
        min_stock: toNumber(form.min_stock),
        max_stock: toNumber(form.max_stock),
        ...(form.warranty_months && { warranty_months: toNumber(form.warranty_months) }),
      };
      if (editingId === "new") {
        const openingQty = toNumber(form.opening_stock);
        // مفيش تشك بوكس "يحتاج سيريال" — كل خانة سيريال اختيارية براحة صاحب المحل. لو كتب
        // سيريال ولو لواحدة بس من القطع، الجهاز ده بقى متتبَّع بالسيريال (serial_required)
        // والخانات الفاضية بتتملى برقم مرجعي داخلي تلقائي عشان العدد يتظبط؛ لو سابهم كلهم
        // فاضيين، الجهاز يتتبع بالكمية بس زي ما هو متعارف عليه. هذا القرار بيتحدد مرة واحدة
        // هنا ومبيتغيرش بعد كده (تعديل لاحق مش بيمسه) عشان ميكسرش حساب المخزون التاريخي.
        const trimmedSerials = openingSerials.map((s) => s.trim());
        const hasAnySerial = trimmedSerials.some(Boolean);
        const finalSerials = hasAnySerial
          ? trimmedSerials.map((s, i) => s || `تلقائي-${Date.now()}-${i + 1}`)
          : [];
        const product = await createProductMutation.mutateAsync({
          input: { ...payload, serial_required: hasAnySerial },
          actorUserId,
        });
        if (openingQty > 0) {
          await receiveStockMutation.mutateAsync({
            product,
            quantity: openingQty,
            serialNumbers: hasAnySerial ? finalSerials : undefined,
            actorUserId,
            reference: "رصيد افتتاحي",
          });
        }
      } else if (editingId) {
        await updateProductMutation.mutateAsync({ id: editingId, patch: payload, actorUserId });
      }
      setEditingId(null);
      setForm(EMPTY_FORM);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "حدث خطأ");
      return;
    }
  }

  function toggleActive(product: Product) {
    updateProductMutation.mutate({
      id: product.id,
      patch: { active: !product.active },
      actorUserId,
    });
  }

  return (
    <div className="flex min-h-screen bg-background">
      <AppSidebar session={session} />
      <main className="flex-1 mx-auto max-w-5xl px-4 py-8">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold text-foreground">
            {goodsEnabled ? "الأصناف" : "الأجهزة (المنتجات)"}
          </h1>
          {editingId === null && !goodsFormOpen && !goodsEnabled && (
            <button
              onClick={startCreate}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              + إضافة جهاز
            </button>
          )}
        </div>

        {goodsEnabled && editingId === null && !goodsFormOpen && !sheetOpen && (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            <button
              type="button"
              onClick={startCreate}
              className="rounded-xl border-2 border-border bg-card p-4 text-center text-base font-bold text-foreground hover:border-primary"
            >
              📱 جهاز جديد
            </button>
            <button
              type="button"
              onClick={() => setGoodsFormOpen(true)}
              className="rounded-xl border-2 border-primary bg-primary/10 p-4 text-center text-base font-bold text-foreground hover:bg-primary/20"
            >
              🍽️ أدوات منزلية
            </button>
            <button
              type="button"
              onClick={() => setSheetOpen(true)}
              className="col-span-2 rounded-xl border-2 border-border bg-card p-4 text-center text-base font-bold text-foreground hover:border-primary sm:col-span-1"
            >
              📄 ارفع شيت إكسيل
            </button>
          </div>
        )}

        {goodsEnabled && sheetOpen && (
          <GoodsSheetImport
            existingNames={products.map((p) => p.name)}
            saving={createGoodsMutation.isPending}
            onCancel={() => setSheetOpen(false)}
            onSave={(items) =>
              createGoodsMutation.mutate(items, {
                onSuccess: () => {
                  playSound("done");
                  toast.success(`اتسجّل ${items.length} صنف`);
                  setSheetOpen(false);
                  setKindFilter("goods");
                },
                onError: (e) => {
                  playSound("error");
                  toast.error(e.message);
                },
              })
            }
          />
        )}

        {goodsEnabled && goodsFormOpen && (
          <GoodsProductForm
            categories={categories.map((c) => c.name)}
            existingNames={products.map((p) => p.name)}
            markupPct={Number(tenantSettings?.goods_cash_markup_pct ?? 0)}
            saving={createGoodsMutation.isPending}
            onCancel={() => setGoodsFormOpen(false)}
            onSave={(items) =>
              createGoodsMutation.mutate(items, {
                onSuccess: () => {
                  playSound("done");
                  setGoodsFormOpen(false);
                  setKindFilter("goods");
                },
                onError: () => playSound("error"),
              })
            }
          />
        )}
        {goodsEnabled && goodsFormOpen && createGoodsMutation.error && (
          <p className="mt-2 text-sm font-bold text-destructive">
            {createGoodsMutation.error.message}
          </p>
        )}

        {editingId !== null && (
          <form
            onSubmit={handleSubmit}
            className="mt-4 space-y-3 rounded-xl border border-border bg-card p-5 shadow-sm"
          >
            <h2 className="text-sm font-bold text-foreground">
              {editingId === "new" ? "جهاز جديد" : "تعديل بيانات الجهاز"}
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label="الاسم *">
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="form-input"
                />
              </Field>
              <Field label="الماركة">
                {addingBrand || brands.length === 0 ? (
                  <div className="flex gap-2">
                    <input
                      value={form.brand}
                      onChange={(e) => setForm({ ...form, brand: e.target.value })}
                      className="form-input"
                      placeholder="اسم ماركة جديدة"
                    />
                    {brands.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setAddingBrand(false)}
                        className="whitespace-nowrap rounded-md border border-input px-3 text-xs font-medium text-foreground hover:bg-accent"
                      >
                        اختيار من القائمة
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <select
                      value={form.brand}
                      onChange={(e) => setForm({ ...form, brand: e.target.value })}
                      className="form-input"
                    >
                      <option value="">اختر ماركة</option>
                      {brands.map((b) => (
                        <option key={b.id} value={b.name}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        setAddingBrand(true);
                        setForm({ ...form, brand: "" });
                      }}
                      className="whitespace-nowrap rounded-md border border-input px-3 text-xs font-medium text-foreground hover:bg-accent"
                    >
                      + ماركة جديدة
                    </button>
                  </div>
                )}
              </Field>
              <Field label="الموديل">
                <input
                  value={form.model}
                  onChange={(e) => setForm({ ...form, model: e.target.value })}
                  className="form-input"
                />
              </Field>
              <Field label="الفئة">
                {addingCategory || categories.length === 0 ? (
                  <div className="flex gap-2">
                    <input
                      value={form.category}
                      onChange={(e) => setForm({ ...form, category: e.target.value })}
                      className="form-input"
                      placeholder="اسم فئة جديدة، مثلاً: ثلاجات"
                    />
                    {categories.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setAddingCategory(false)}
                        className="whitespace-nowrap rounded-md border border-input px-3 text-xs font-medium text-foreground hover:bg-accent"
                      >
                        اختيار من القائمة
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <select
                      value={form.category}
                      onChange={(e) => setForm({ ...form, category: e.target.value })}
                      className="form-input"
                    >
                      <option value="">اختر فئة</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        setAddingCategory(true);
                        setForm({ ...form, category: "" });
                      }}
                      className="whitespace-nowrap rounded-md border border-input px-3 text-xs font-medium text-foreground hover:bg-accent"
                    >
                      + فئة جديدة
                    </button>
                  </div>
                )}
              </Field>
              <Field label="الوحدة">
                {customUnit ? (
                  <div className="flex gap-2">
                    <input
                      value={form.unit}
                      onChange={(e) => setForm({ ...form, unit: e.target.value })}
                      className="form-input"
                      placeholder="وحدة مخصصة"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setCustomUnit(false);
                        setForm({ ...form, unit: UNIT_OPTIONS[0] ?? "قطعة" });
                      }}
                      className="whitespace-nowrap rounded-md border border-input px-3 text-xs font-medium text-foreground hover:bg-accent"
                    >
                      اختيار من القائمة
                    </button>
                  </div>
                ) : (
                  <select
                    value={form.unit}
                    onChange={(e) => {
                      if (e.target.value === "__other__") {
                        setCustomUnit(true);
                        setForm({ ...form, unit: "" });
                      } else {
                        setForm({ ...form, unit: e.target.value });
                      }
                    }}
                    className="form-input"
                  >
                    {UNIT_OPTIONS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                    <option value="__other__">أخرى...</option>
                  </select>
                )}
              </Field>
              <Field label="الضمان (بالشهور)">
                <input
                  type="number"
                  min="0"
                  value={form.warranty_months}
                  onChange={(e) => setForm({ ...form, warranty_months: e.target.value })}
                  className="form-input"
                />
              </Field>
              <Field label="سعر التكلفة">
                <input
                  type="number"
                  min="0"
                  required
                  value={form.cost_price}
                  onChange={(e) => setForm({ ...form, cost_price: e.target.value })}
                  className="form-input"
                />
              </Field>
              <Field label="السعر النقدي *">
                <input
                  type="number"
                  min="0"
                  required
                  value={form.cash_price}
                  onChange={(e) => setForm({ ...form, cash_price: e.target.value })}
                  className="form-input"
                />
                <span className="block text-[11px] text-muted-foreground">
                  ده السعر الأساسي بس — سعر التقسيط بيتغيّر تلقائيًا وقت البيع حسب الخطة والفايدة
                  اللي هتختارها، مش محتاج تحدده هنا.
                </span>
              </Field>
              <Field label="الحد الأدنى للمخزون">
                <input
                  type="number"
                  min="0"
                  value={form.min_stock}
                  onChange={(e) => setForm({ ...form, min_stock: e.target.value })}
                  className="form-input"
                />
                <span className="block text-[11px] text-muted-foreground">
                  لما الكمية المتاحة توصل للرقم ده أو أقل، هيظهر تنبيه "مخزون منخفض" في لوحة التحكم
                  والإشعارات.
                </span>
              </Field>
              {editingId !== "new" && (
                <div className="flex items-end pb-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    نوع التتبع:{" "}
                    <span className="font-bold text-foreground">
                      {products.find((p) => p.id === editingId)?.serial_required
                        ? "بالسيريال"
                        : "بالكمية"}
                    </span>{" "}
                    (يتحدد مرة واحدة وقت إنشاء الجهاز، مش قابل للتغيير بعد كده)
                  </span>
                </div>
              )}
            </div>

            {editingId === "new" && (
              <div className="rounded-lg border border-border bg-muted/30 p-3">
                <Field label="الكمية المتاحة الآن (اختياري)">
                  <input
                    type="number"
                    min="0"
                    value={form.opening_stock}
                    onChange={(e) => onOpeningStockChange(e.target.value)}
                    className="form-input max-w-xs"
                    dir="ltr"
                  />
                  <span className="block text-[11px] text-muted-foreground">
                    لو عندك كمية جاهزة تتباع دلوقتي من الجهاز ده، اكتبها هنا فتتسجل فورًا في
                    المخزون. سيبها 0 لو مفيش كمية دلوقتي — تقدر تضيف كمية في أي وقت لاحق من زرار
                    "استلام كمية" داخل صفحة الجهاز نفسه.
                  </span>
                </Field>
                {toNumber(form.opening_stock) > 0 && (
                  <div className="mt-3 space-y-2">
                    <span className="text-xs font-medium text-foreground">
                      رقم السيريال لكل قطعة (اختياري — اكتبه لو عندك، أو سيبه فاضي)
                    </span>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {openingSerials.map((value, i) => (
                        <input
                          key={i}
                          value={value}
                          onChange={(e) => {
                            const next = [...openingSerials];
                            next[i] = e.target.value;
                            setOpeningSerials(next);
                          }}
                          placeholder={`سيريال #${i + 1} (اختياري)`}
                          className="form-input"
                          dir="ltr"
                        />
                      ))}
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      لو كتبت سيريال لقطعة واحدة على الأقل، الجهاز ده هيتتبع بالسيريال — أي خانة
                      سابها فاضية هتاخد رقم مرجعي تلقائي. لو سبتهم كلهم فاضيين، الجهاز هيتتبع
                      بالكمية بس زي المعتاد.
                    </p>
                  </div>
                )}
              </div>
            )}

            {formError && <p className="text-sm text-destructive">{formError}</p>}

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
                  setFormError(null);
                }}
                className="rounded-md border border-input px-4 py-2 text-sm font-medium text-foreground hover:bg-accent"
              >
                إلغاء
              </button>
            </div>
          </form>
        )}

        {goodsEnabled && (
          <div className="mt-6 flex gap-2">
            {(
              [
                ["all", "الكل"],
                ["device", "أجهزة"],
                ["goods", "أدوات"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setKindFilter(value)}
                className={
                  kindFilter === value
                    ? "rounded-md bg-primary px-3 py-1.5 text-sm font-bold text-primary-foreground"
                    : "rounded-md border border-input px-3 py-1.5 text-sm font-medium text-foreground hover:bg-accent"
                }
              >
                {label}
              </button>
            ))}
          </div>
        )}

        <div className="mt-6 max-h-[26rem] overflow-y-auto overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-right text-sm">
            <thead className="sticky top-0 z-10 border-b border-border bg-card text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">الكود</th>
                <th className="px-4 py-3 font-medium">الاسم</th>
                <th className="px-4 py-3 font-medium">الماركة/الموديل</th>
                <th className="px-4 py-3 font-medium">المخزون</th>
                <th className="px-4 py-3 font-medium">السعر</th>
                <th className="px-4 py-3 font-medium">الحالة</th>
                <th className="px-4 py-3 font-medium"></th>
              </tr>
            </thead>
            <tbody>
              {visibleProducts.map((product) => (
                <tr key={product.id} className="border-b border-border last:border-0">
                  <td className="px-4 py-3 text-muted-foreground" dir="ltr">
                    {product.code}
                  </td>
                  <td className="px-4 py-3 font-medium text-foreground">
                    <Link
                      to="/products/$id"
                      params={{ id: product.id }}
                      className="hover:underline"
                    >
                      {product.name}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {[product.brand, product.model].filter(Boolean).join(" / ") || "—"}
                  </td>
                  <td className="px-4 py-3 font-medium text-foreground" dir="ltr">
                    {stockBy.get(product.id) ?? 0}
                  </td>
                  <td className="px-4 py-3 font-medium text-foreground" dir="ltr">
                    {(product.cash_price ?? 0).toLocaleString("ar-EG")} ج.م
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={
                        product.active
                          ? "rounded-full bg-success/15 px-2 py-0.5 text-xs font-medium text-success"
                          : "rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground"
                      }
                    >
                      {product.active ? "نشط" : "موقوف"}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-left">
                    {canEditDelete && (
                      <button
                        onClick={() => startEdit(product)}
                        className="ml-2 text-xs font-medium text-primary hover:underline"
                      >
                        تعديل
                      </button>
                    )}
                    {canEditDelete && (
                      <button
                        onClick={() => toggleActive(product)}
                        className="ml-2 text-xs font-medium text-muted-foreground hover:underline"
                      >
                        {product.active ? "إيقاف" : "تفعيل"}
                      </button>
                    )}
                    {canEditDelete && (
                      <button
                        onClick={() => void handleDelete(product)}
                        className="text-xs font-medium text-destructive hover:underline"
                      >
                        حذف
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              <MoreRows more={more} colSpan={7} />
              {shownProducts.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-muted-foreground">
                    {isLoading ? "جارٍ التحميل..." : "لا يوجد أجهزة بعد."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {deleteError && <p className="mt-2 text-sm text-destructive">{deleteError}</p>}
        {passwordDialog}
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
