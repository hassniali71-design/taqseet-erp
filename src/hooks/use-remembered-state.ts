import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";

/**
 * بند 99 — الصفحة تفتكر هي كانت واقفة على إيه (كلمة البحث، التاب، العميل المختار، التواريخ،
 * ومكان الجدول) لما المستخدم يروح صفحة تانية ويرجع — بزرار الرجوع أو من القايمة.
 *
 * الحفظ في `sessionStorage` (الشباك ده بس، وبيتمسح لما البرنامج يتقفل خالص أو مع الخروج —
 * `forgetRememberedPages`). مفيش أي حاجة بتتبعت للسيرفر ومالهاش علاقة بالبيانات نفسها.
 */
const PREFIX = "hesba-page:";

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function read<T>(key: string): { found: boolean; value?: T } {
  const s = storage();
  if (!s) return { found: false };
  try {
    const raw = s.getItem(PREFIX + key);
    return raw === null ? { found: false } : { found: true, value: JSON.parse(raw) as T };
  } catch {
    return { found: false };
  }
}

function write(key: string, value: unknown) {
  try {
    storage()?.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // المساحة مليانة أو التخزين مقفول — الصفحة تشتغل عادي من غير ما تفتكر.
  }
}

/** قراءة وكتابة مباشرة لنفس المخزن (بند 100 — عدد الصفوف المرسومة). */
export function readRemembered<T>(key: string): T | undefined {
  return read<T>(key).value;
}
export function writeRemembered(key: string, value: unknown) {
  write(key, value);
}

/** زي `useState` بالظبط، بس القيمة بتفضل لما الصفحة تتقفل وتتفتح تاني. */
export function useRememberedState<T>(
  key: string,
  initial: T | (() => T),
): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    const saved = read<T>(key);
    if (saved.found) return saved.value as T;
    return typeof initial === "function" ? (initial as () => T)() : initial;
  });
  useEffect(() => {
    write(key, value);
  }, [key, value]);
  return [value, setValue];
}

/**
 * مكان الجدول (السكرول جوه الصندوق). بيترجع لما الصفوف تتحمّل (`contentKey` بيتغيّر لما عددها
 * يتغيّر)، ومرة واحدة بس — بعد كده المستخدم هو اللي بيحرّك.
 */
export function useRememberedScroll<E extends HTMLElement = HTMLDivElement>(
  key: string,
  contentKey: unknown,
) {
  const ref = useRef<E | null>(null);
  const done = useRef(false);
  const storageKey = `scroll:${key}`;

  useEffect(() => {
    const el = ref.current;
    if (!el || done.current) return;
    const saved = read<number>(storageKey);
    if (!saved.found || !saved.value) {
      done.current = true;
      return;
    }
    if (el.scrollHeight - el.clientHeight >= saved.value) {
      el.scrollTop = saved.value;
      done.current = true;
    }
  }, [storageKey, contentKey]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const onScroll = () => {
      done.current = true;
      if (t) clearTimeout(t);
      t = setTimeout(() => write(storageKey, el.scrollTop), 120);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      if (t) clearTimeout(t);
    };
  }, [storageKey, contentKey]);

  return ref;
}

/** بيمسح كل اللي الصفحات فاكراه — بيتنادى عند تسجيل الخروج. */
export function forgetRememberedPages() {
  const s = storage();
  if (!s) return;
  try {
    for (let i = s.length - 1; i >= 0; i--) {
      const k = s.key(i);
      if (k?.startsWith(PREFIX)) s.removeItem(k);
    }
  } catch {
    // مفيش مشكلة
  }
}

/**
 * بند 99 — مسودة الفاتورة: نفس الحفظ، تحت اسم واحد لكل فاتورة (`draft:<scope>:<الخانة>`)، عشان
 * لو طلع من الفاتورة ورجع يلاقيها زي ما سابها. بتتمسح أول ما الفاتورة تتحفظ (`forgetDraft`).
 * المسودة كلام محفوظ على الجهاز بس — مبتحجزش مخزن ولا سيريال، والحفظ بيتأكد من كل حاجة من جديد.
 */
export function useDraftField<T>(
  scope: string,
  field: string,
  initial: T | (() => T),
): [T, Dispatch<SetStateAction<T>>] {
  return useRememberedState<T>(`draft:${scope}:${field}`, initial);
}

/** فيه مسودة متسابة للفاتورة دي؟ (بيتقري مرة واحدة أول ما الصفحة تفتح) */
export function hasDraft(scope: string): boolean {
  const s = storage();
  if (!s) return false;
  const prefix = `${PREFIX}draft:${scope}:`;
  try {
    for (let i = 0; i < s.length; i++) if (s.key(i)?.startsWith(prefix)) return true;
  } catch {
    return false;
  }
  return false;
}

export function forgetDraft(scope: string) {
  const s = storage();
  if (!s) return;
  const prefix = `${PREFIX}draft:${scope}:`;
  try {
    for (let i = s.length - 1; i >= 0; i--) {
      const k = s.key(i);
      if (k?.startsWith(prefix)) s.removeItem(k);
    }
  } catch {
    // مفيش مشكلة
  }
}
