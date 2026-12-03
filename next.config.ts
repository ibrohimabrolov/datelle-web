import type { NextConfig } from "next";

/* The client marketplace was removed on 2026-12-03 (code kept on branch archive/marketplace-v1).
   Its old URLs still redirect home so shared links don't 404. */
const OLD_MARKETPLACE_ROUTES = ["/bozor", "/studiyalar", "/studio/:slug", "/studio/:slug/taklif", "/kirish", "/sorov/:path*", "/bronlarim", "/hamkorlar/:path*", "/hamkorlar", "/kafolat", "/biz-haqimizda", "/yordam", "/oferta"];

/* Pages may only be framed by ourselves — except the panel, which Telegram Web opens as a Mini App
   in an iframe. /api is left out: file responses set their own stricter CSP. */
const TELEGRAM_FRAMES = "https://web.telegram.org https://*.telegram.org https://telegram.org";
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/((?!api/).*)", headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'self'" }] },
      // later rule wins for the same key
      { source: "/panel/:path*", headers: [{ key: "Content-Security-Policy", value: `frame-ancestors 'self' ${TELEGRAM_FRAMES}` }] },
      { source: "/panel", headers: [{ key: "Content-Security-Policy", value: `frame-ancestors 'self' ${TELEGRAM_FRAMES}` }] },
    ];
  },
  async redirects() {
    return [
      // the landing moved from /biznes to the root (2026-11-19) — keep old shared links working
      { source: "/biznes", destination: "/", permanent: true },
      { source: "/ru/biznes", destination: "/ru", permanent: true },
      ...OLD_MARKETPLACE_ROUTES.map((source) => ({ source, destination: "/", permanent: false })), // 307: the URLs may be reused later
      { source: "/admin", destination: "/admin/floreal", permanent: false },
    ];
  },
  /* config options here */
  cacheComponents: true,
  // Two root layouts (app/(uz), app/(ru)) → unmatched URLs render app/global-not-found.tsx
  experimental: { globalNotFound: true },
  partialPrefetching: true,
  // Smeta PDF reads Inter TTFs from disk at runtime
  outputFileTracingIncludes: { "/api/panel/orders/*/smeta": ["./assets/fonts/*.ttf"] },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
