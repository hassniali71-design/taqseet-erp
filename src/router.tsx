import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const router = createRouter({
    routeTree,
    scrollRestoration: true,
    // بند 100 — ملف الصفحة بيتحمّل أول ما الصباع يلمس الزرار (أو الماوس يقف عليه)، قبل ما يتفتح.
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
  });

  return router;
};
