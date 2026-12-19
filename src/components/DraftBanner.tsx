/** بند 99 — سطر صغير فوق الفاتورة لما يرجع يلاقي فاتورة كان بيعبيها ومحفظهاش. */
export function DraftBanner({ show, onReset }: { show: boolean; onReset: () => void }) {
  if (!show) return null;
  return (
    <div className="no-print mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground">
      <span>دي فاتورة كنت بتعبيها ومحفظتهاش — كمّل من مكان ما وقفت.</span>
      <button
        type="button"
        onClick={onReset}
        className="rounded-md border border-input bg-card px-3 py-1 text-xs font-medium hover:bg-accent"
      >
        ابدأ من جديد
      </button>
    </div>
  );
}
