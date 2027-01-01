import type { NextConfig } from "next";

const apiBase = (process.env.API_BASE_URL ?? "http://127.0.0.1:8000").replace(/\/$/, "");

const nextConfig: NextConfig = {
  // Do not advertise the framework in response headers.
  poweredByHeader: false,
  // The browser only ever talks to this origin; /api/* is proxied server-side
  // to the FastAPI backend (backend/), so preview/deployed setups need no CORS.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiBase}/api/:path*` }];
  },
};

export default nextConfig;
