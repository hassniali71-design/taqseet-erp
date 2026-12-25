import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { supabase } from "@/lib/supabase-client";

/** بند 74 — "البيانات تتجدد لوحدها": اشتراك Supabase Realtime على جداول المحل (migration 0028
 * بيضيفها للـpublication). أي إضافة/تعديل من أي جهاز تاني (موظف بيحصّل من التابلت والمالك فاتح
 * الشاشة على الكمبيوتر) بيخلي الصفحات المفتوحة تعيد جلب الجدول ده لوحدها في أقل من ثانية — من غير
 * Refresh. اسم كل جدول هو نفسه مفتاح الـquery في useTenantList، فالـinvalidate بيوصل لكل صفحة
 * بتستخدمه. التغييرات بتتجمع (debounce) عشان دفعة تحصيل بتعدّل كذا قسط تعمل إعادة جلب واحدة.
 *
 * لو migration 0028 لسه متطبّقش، الاشتراك بينجح بس مفيش أحداث بتوصل — والنظام بيفضل شغال عادي
 * (كل عملية على نفس الجهاز بتحدّث الشاشة بنفسها، وأي صفحة بتتجدد لما تتفتح أو ترجع لها). */
const SYNCED_TABLES = [
  "customers",
  "guarantors",
  "products",
  "product_serials",
  "inventory_movements",
  "sales",
  "sale_returns",
  "exchange_transactions",
  "delivery_orders",
  "installment_plans",
  "installment_contracts",
  "installments",
  "installment_payments",
  "promises_to_pay",
  "restructure_events",
  "suppliers",
  "purchases",
  "supplier_payments",
  "treasury_accounts",
  "treasury_movements",
  "shifts",
  "expenses",
  "journal_entries",
  "partners",
  "partner_transactions",
] as const;

/** بند 100 — قناة واحدة طول ما البرنامج مفتوح. القايمة الجانبية بتتركّب من جديد مع كل صفحة، فكانت
 * القناة بتتقفل وتتفتح على الـ25 جدول مع **كل نقلة** — شغل على الجهاز والسيرفر، وأي تغيير من جهاز تاني
 * في اللحظة دي كان ممكن يفوت. دلوقتي بتفضل مفتوحة، وبتتقفل بس لو مفيش ولا صفحة محتاجاها (خروج). */
const CLOSE_AFTER_MS = 5_000;
type SharedChannel = {
  tenantId: string;
  queryClient: QueryClient;
  users: number;
  closeTimer: ReturnType<typeof setTimeout> | null;
  stop: () => void;
};
let shared: SharedChannel | null = null;

function openChannel(tenantId: string, queryClient: QueryClient, onClosed: () => void): () => void {
  const pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    for (const table of pending) {
      void queryClient.invalidateQueries({ queryKey: [table, tenantId] });
    }
    pending.clear();
  };

  let channel = supabase.channel(`tenant-sync-${tenantId}`);
  for (const table of SYNCED_TABLES) {
    channel = channel.on(
      "postgres_changes",
      { event: "*", schema: "public", table, filter: `tenant_id=eq.${tenantId}` },
      () => {
        pending.add(table);
        if (!timer) timer = setTimeout(flush, 400);
      },
    );
  }
  let stopped = false;
  let joinedBefore = false;
  channel.subscribe((status) => {
    if (stopped) return;
    if (status === "SUBSCRIBED") {
      // رجعت بعد ما كانت فصلت (النت وقع أو الجهاز نام): نجيب التغييرات اللي فاتت في الوقت ده.
      if (joinedBefore) {
        for (const table of SYNCED_TABLES) pending.add(table);
        if (!timer) timer = setTimeout(flush, 400);
      }
      joinedBefore = true;
    } else if (status === "CLOSED") {
      // السيرفر قفلها: أول صفحة تتفتح بعد كده بتفتح قناة جديدة.
      onClosed();
    }
  });

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    void supabase.removeChannel(channel);
  };
}

export function useRealtimeSync(tenantId: string | undefined) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!tenantId) return;
    if (shared && (shared.tenantId !== tenantId || shared.queryClient !== queryClient)) {
      if (shared.closeTimer) clearTimeout(shared.closeTimer);
      shared.stop();
      shared = null;
    }
    if (!shared) {
      const opened: SharedChannel = {
        tenantId,
        queryClient,
        users: 0,
        closeTimer: null,
        stop: () => undefined,
      };
      opened.stop = openChannel(tenantId, queryClient, () => {
        if (shared !== opened) return;
        shared = null;
        opened.stop();
      });
      shared = opened;
    }
    const mine = shared;
    mine.users += 1;
    if (mine.closeTimer) clearTimeout(mine.closeTimer);
    mine.closeTimer = null;

    return () => {
      mine.users -= 1;
      if (mine.users > 0 || shared !== mine) return;
      mine.closeTimer = setTimeout(() => {
        if (shared !== mine) return;
        shared = null;
        mine.stop();
      }, CLOSE_AFTER_MS);
    };
  }, [tenantId, queryClient]);
}
