/** بند 99 — الرجوع خطوة: الدالة اللي بترجّع، واختصار الكيبورد (Alt + ← في أي وقت، وBackspace
 * لما المستخدم مش بيكتب في خانة ومفيش شباك مفتوح). الزرار نفسه في `components/BackButton.tsx`. */
import { useCanGoBack, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect } from "react";

export function useGoBack() {
  const router = useRouter();
  const navigate = useNavigate();
  const canGoBack = useCanGoBack();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const atHome = pathname === "/dashboard" || pathname === "/";
  const goBack = useCallback(() => {
    if (canGoBack) router.history.back();
    else if (!atHome) void navigate({ to: "/dashboard" });
  }, [canGoBack, atHome, router, navigate]);
  return { goBack, available: canGoBack || !atHome };
}

/** الشخص بيكتب دلوقتي؟ (خانة كتابة، قايمة اختيار، أو مكان قابل للكتابة) */
function isEditing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = (target as HTMLInputElement).type;
    return !["button", "submit", "reset", "checkbox", "radio", "range", "color", "file"].includes(
      type,
    );
  }
  return false;
}

/** بيسمع لـ Alt + ← وBackspace في كل الصفحات. بيتركّب مرة واحدة من القايمة الجانبية. */
export function useBackShortcut() {
  const { goBack, available } = useGoBack();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !available) return;
      const altLeft = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === "ArrowLeft";
      const backspace =
        e.key === "Backspace" &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey &&
        !e.repeat &&
        !isEditing(e.target) &&
        !document.querySelector('[role="dialog"], [aria-modal="true"]');
      if (!altLeft && !backspace) return;
      e.preventDefault();
      goBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goBack, available]);
}
