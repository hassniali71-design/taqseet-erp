import {
  Outlet,
  Link,
  createRootRoute,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { Toaster } from "../components/ui/sonner";
import { AppStatusBar } from "../components/AppStatusBar";
// بيتستورد هنا عشان يمسك حدث التسطيب أول ما البرنامج يحمّل، ويسجّل عامل الخدمة (بند 79).
import "../lib/pwa";
import { startTableCards } from "../lib/table-cards";
import { installSoundUnlock } from "../lib/sounds";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">الصفحة غير موجودة</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          الصفحة التي تبحث عنها غير موجودة أو تم نقلها.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            العودة للرئيسية
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error(error);
  const router = useRouter();

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          حدث خطأ أثناء تحميل الصفحة
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">حاول تحديث الصفحة أو العودة للرئيسية.</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            إعادة المحاولة
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            الرئيسية
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "حسبة — نظام إدارة محلات الأجهزة الكهربائية والتقسيط" },
      {
        name: "description",
        content:
          "حسبة (HESBA): نظام ERP SaaS متعدد المستأجرين لمحلات الأجهزة الكهربائية والمنزلية، يدير البيع النقدي والتقسيط والمخزون والتحصيل والمحاسبة.",
      },
      { property: "og:type", content: "website" },
      { name: "theme-color", content: "#1B2A41" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "icon", href: "/favicon.ico", type: "image/x-icon" },
      // التسطيب على الجهاز (بند 79)
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/icons/icon-192.png" },
    ],
  }),

  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  /** First real use of @tanstack/react-query in this project — the Foundation layer
   * (tenants/users/roles/permissions/audit_logs, see src/lib/supabase-queries.ts) is the
   * first slice reading from real Supabase instead of the Mock data-store. `useState` (not a
   * module-level singleton) keeps this instance scoped per component tree, matching
   * TanStack Start's SSR guidance — a shared client would leak cached data between requests
   * on the server. */
  // staleTime 5 دقايق (بند 78): كل فتحة صفحة كانت بتعيد تحميل جداول المحل كاملة حتى لو اتجابت من
  // ثواني — ده بيستهلك "Egress" (حد النقل الشهري في خطة Supabase المجانية) من غير فايدة. التحديث
  // الحقيقي بييجي من: أي عملية على نفس الجهاز (invalidate فوري)، والتغييرات من أي جهاز تاني
  // لحظيًا (useRealtimeSync — محتاج migration 0028)، والرجوع للتاب بعد 5 دقايق.
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 5 * 60_000,
            // بند 100 — البيانات بتفضل في الذاكرة طول ما البرنامج مفتوح. الافتراضي (5 دقايق) كان
            // بيرمي جداول أي صفحة سابها من شوية، فالرجوع ليها كان بيبدأ بصفحة فاضية.
            gcTime: 24 * 60 * 60_000,
          },
        },
      }),
  );

  // التليفون: الجداول بتبقى كروت (بند 81).
  // + الأصوات بتتجهّز مع أول لمسة، وصوت الضغطة والكتابة لكل الصفحات من مكان واحد (بند 82).
  useEffect(() => {
    startTableCards();
    installSoundUnlock();
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <Outlet />
      <AppStatusBar />
      <Toaster richColors position="top-center" dir="rtl" />
    </QueryClientProvider>
  );
}
