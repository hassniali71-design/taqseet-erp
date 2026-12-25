/** بند 100 — الجداول الكبيرة بترسم أول صفوف بس، والباقي بيترسم لوحده وأنت نازل.
 *
 * كل صفحة كانت بترسم كل صفوف الجدول (مئات، وكل صف في التحصيل فيه خانات وتاريخ وزرار) مع كل فتحة،
 * مع إن الظاهر على الشاشة حوالي 8 صفوف. البحث والفلتر والأعداد والإجماليات بتفضل على **كل** البيانات
 * — اللي بيتقسّم هو الرسم بس.
 *
 * `scrollKey` = نفس مفتاح useRememberedScroll: لو الصفحة راجعة لمكان قديم في الجدول، بترسم نفس عدد
 * الصفوف اللي كان وصلها، عشان المكان يرجع مظبوط. */
import { useCallback, useEffect, useRef, useState } from "react";

import { readRemembered, writeRemembered } from "@/hooks/use-remembered-state";

const STEP = 40;

export function useRowWindow<T>(rows: readonly T[], scrollKey?: string) {
  const [count, setCount] = useState(() => {
    if (!scrollKey || !readRemembered<number>(`scroll:${scrollKey}`)) return STEP;
    return Math.max(STEP, readRemembered<number>(`rows:${scrollKey}`) ?? STEP);
  });
  const moreRef = useRef<HTMLElement | null>(null);
  const total = rows.length;
  const hasMore = count < total;

  const showMore = useCallback(() => setCount((c) => c + STEP), []);

  useEffect(() => {
    if (scrollKey) writeRemembered(`rows:${scrollKey}`, count);
  }, [scrollKey, count]);

  useEffect(() => {
    const el = moreRef.current;
    if (!el || !hasMore || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) showMore();
      },
      { root: el.closest(".overflow-y-auto"), rootMargin: "800px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, count, total, showMore]);

  return {
    visible: hasMore ? rows.slice(0, count) : rows,
    more: { hasMore, shown: Math.min(count, total), total, showMore, moreRef },
  };
}

export type RowWindowMore = ReturnType<typeof useRowWindow>["more"];
