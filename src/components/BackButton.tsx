/** بند 99 — زرار «رجوع» جوه البرنامج نفسه.
 *
 * البرنامج لما بيتسطّب على الكمبيوتر بيفتح في شباك لوحده من غير شريط المتصفح، فمكانش فيه أي
 * زرار يرجّعك خطوة. الزرار ده بيرجّع للصفحة اللي قبلها (اللي بتفتكر بحثها وفلترها وجدولها —
 * `use-remembered-state.ts`)، ولو مفيش صفحة قبلها بيروح للوحة التحكم.
 *
 * من الكيبورد: Alt + ← في أي وقت، وBackspace لما المستخدم **مش** بيكتب في خانة (جوه الخانة
 * Backspace بيفضل بيمسح حرف زي العادي) ومفيش شباك مفتوح. */
import { ArrowRight } from "lucide-react";

import { useGoBack } from "@/hooks/use-go-back";
import { cn } from "@/lib/utils";

export function BackButton({ className, compact }: { className?: string; compact?: boolean }) {
  const { goBack, available } = useGoBack();
  if (!available) return null;
  return (
    <button
      type="button"
      onClick={goBack}
      title="رجوع خطوة (Backspace أو Alt + ←)"
      aria-label="رجوع"
      className={cn(
        "flex items-center gap-1 rounded-md text-sm font-medium transition-colors",
        compact
          ? "h-9 w-9 justify-center hover:bg-white/10"
          : "border border-input bg-card px-3 py-1.5 text-foreground shadow-sm hover:bg-accent",
        className,
      )}
    >
      <ArrowRight className="h-4 w-4" />
      {!compact && <span>رجوع</span>}
    </button>
  );
}
