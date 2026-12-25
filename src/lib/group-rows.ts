import type { InventoryMovement, Product, ProductSerial } from "@/types";

/** بند 100 — تجميع الصفوف في لفة واحدة بدل ما كل عقد/صنف يلف على الجدول كله. */
export function groupRows<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = out.get(k);
    if (list) list.push(row);
    else out.set(k, [row]);
  }
  return out;
}

/** رصيد كل الأصناف مرة واحدة — نفس قاعدة `computeProductStock` بالحرف: الصنف بسيريال = عدد السيريالات
 * المتاحة، وغيره = مجموع حركاته. */
export function computeStockByProduct(
  products: readonly Product[],
  serials: readonly ProductSerial[],
  movements: readonly InventoryMovement[],
): Map<string, number> {
  const available = new Map<string, number>();
  for (const s of serials) {
    if (s.status === "available")
      available.set(s.product_id, (available.get(s.product_id) ?? 0) + 1);
  }
  const moved = new Map<string, number>();
  for (const m of movements) moved.set(m.product_id, (moved.get(m.product_id) ?? 0) + m.quantity);
  return new Map(
    products.map((p) => [p.id, (p.serial_required ? available : moved).get(p.id) ?? 0]),
  );
}
