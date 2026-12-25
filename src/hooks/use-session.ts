import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import {
  getSession,
  signOut,
  subscribeData,
  validateSession,
  type Session,
} from "@/lib/data-store";

/** بند 100 — بعد أول صفحة الجلسة بتتقرا على طول، فالصفحة الجديدة بترسم نفسها من أول مرة بدل ما ترسم
 * شاشة فاضية الأول. أول تحميل بس هو اللي لازم يبدأ بـundefined (عشان يطابق رسم السيرفر). */
let hydrated = false;

/** آخر مرة السيرفر أكّد فيها إن الجلسة سليمة. التأكيد كان بيتعمل مع كل نقلة بين الصفحات (طلبين كل
 * مرة)؛ دلوقتي مرة كل دقيقتين بالكتير، ومع كل رجوع للشباك زي ما كان. */
const REVALIDATE_MS = 2 * 60_000;
let verified: { userId: string; at: number } | null = null;

/**
 * `undefined` = not yet checked (matches both the server render and the client's first paint,
 * since reading localStorage during render would desync SSR/CSR output and trigger a
 * hydration mismatch — see the note left in the original dashboard.tsx).
 */
export function useSession(): Session | null | undefined {
  const [session, setSession] = useState<Session | null | undefined>(() =>
    hydrated ? getSession() : undefined,
  );

  useEffect(() => {
    hydrated = true;
    const refresh = () =>
      setSession((prev) => {
        const next = getSession();
        // نفس الجلسة = نفس القيمة، عشان الصفحة مترسمش نفسها مرة زيادة.
        return prev && next && JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
      });
    refresh();
    return subscribeData(refresh);
  }, []);

  // الجلسة المخزَّنة محليًا ممكن تفضل شايفة المستخدم "داخل" حتى لو جلسة Supabase الحقيقية باظت
  // أو اختلفت (تاب فضل مفتوح فترة طويلة، تبديل حساب من غير مزامنة كاملة...) — القراءة بتفضل
  // شغالة (أو بترجع فاضية بصمت)، لكن أول عملية كتابة كانت بترفض من الـRLS برسالة Postgres
  // مبهمة للمستخدم النهائي. هنا بنتأكد فعليًا مع السيرفر عند أول تحميل للصفحة وعند رجوع التاب
  // للتركيز (أكتر لحظة واقعية لاكتشاف جلسة باظت وهي مفتوحة)، وبنسجّل خروج برسالة واضحة بدل ما
  // نسيبه يوصل للرسالة المبهمة دي.
  useEffect(() => {
    let cancelled = false;
    async function check() {
      const cached = getSession();
      if (!cached) return;
      const valid = await validateSession(cached);
      verified = valid ? { userId: cached.user_id, at: Date.now() } : null;
      if (!cancelled && !valid) {
        toast.error("انتهت الجلسة — سجّل دخول تاني");
        signOut();
      }
    }
    const cached = getSession();
    const fresh =
      verified && verified.userId === cached?.user_id && Date.now() - verified.at < REVALIDATE_MS;
    if (!fresh) void check();
    window.addEventListener("focus", check);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", check);
    };
  }, []);

  return session;
}

/** Same as `useSession`, but redirects to /login once it's confirmed there's no session. */
export function useRequireSession(): Session | null {
  const session = useSession();
  const navigate = useNavigate();

  useEffect(() => {
    if (session === null) void navigate({ to: "/login" });
  }, [session, navigate]);

  return session ?? null;
}
