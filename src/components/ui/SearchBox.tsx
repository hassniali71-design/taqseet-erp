import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

/**
 * بند 98 — خانة بحث بتكتب على طول مهما كانت الصفحة تقيلة.
 *
 * المشكلة اللي اتصلحت (شكوى مركز التحصيل): الخانة القديمة كانت بتحط كل حرف في حالة الصفحة كلها،
 * فمع كل حرف الصفحة بتعيد حساب كل العقود والأقساط وترسم الجدول كله من الأول. على تابلت ضعيف ده
 * بياخد وقت، فالحروف بتتأخر وبتكمّل تتكتب (أو تتمسح) بعد ما الإيد تسيب الكيبورد.
 *
 * هنا الحرف بيظهر في الخانة نفسها فورًا (حالة صغيرة جوه الخانة بس)، والصفحة بتاخد كلمة البحث بعد
 * ما الكتابة تهدى شوية (`delay`)، أو على طول لو الخانة اتفضّت أو اتداس Enter. نفس الـ`value`/`onChange`
 * بتوع الخانة العادية، فمفيش أي تغيير في طريقة البحث نفسها.
 */
export function SearchBox({
  value,
  onChange,
  placeholder,
  className,
  delay = 180,
  dir,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  delay?: number;
  dir?: "rtl" | "ltr";
}) {
  const [text, setText] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSent = useRef(value);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // لو الصفحة نفسها غيّرت/فضّت البحث — من غير ما نمسح كتابة لسه متبعتتش.
  useEffect(() => {
    if (value !== lastSent.current) {
      lastSent.current = value;
      setText(value);
    }
  }, [value]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  function send(next: string) {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (next === lastSent.current) return;
    lastSent.current = next;
    onChangeRef.current(next);
  }

  function handleChange(next: string) {
    setText(next);
    if (next.trim() === "") {
      send(next);
      return;
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => send(next), delay);
  }

  return (
    <input
      type="text"
      value={text}
      dir={dir}
      autoComplete="off"
      placeholder={placeholder}
      onChange={(e) => handleChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") send(text);
      }}
      onBlur={() => send(text)}
      className={cn("form-input", className)}
    />
  );
}
