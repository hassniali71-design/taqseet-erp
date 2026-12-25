import type { RowWindowMore } from "@/hooks/use-row-window";

/** آخر سطر في جدول كبير (بند 100): بيكمّل رسم الصفوف لوحده لما توصله، أو بالضغط عليه. */
export function MoreRows({ more, colSpan }: { more: RowWindowMore; colSpan?: number }) {
  if (!more.hasMore) return null;
  const button = (
    <button
      type="button"
      ref={(el) => {
        more.moreRef.current = el;
      }}
      onClick={more.showMore}
      className="w-full px-4 py-3 text-center text-xs font-medium text-muted-foreground hover:underline"
    >
      ظاهر {more.shown.toLocaleString("ar-EG")} من {more.total.toLocaleString("ar-EG")} — انزل لتحت
      أو دوس هنا للباقي
    </button>
  );
  if (colSpan === undefined) return button;
  return (
    <tr>
      <td colSpan={colSpan}>{button}</td>
    </tr>
  );
}
