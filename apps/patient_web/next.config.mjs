const config = {
  poweredByHeader: false,
  experimental: { cpus: 2 },
  ...(process.env.MV_VERIFY_BUILD === "1" ? { distDir: ".next-verify" } : {}),
  ...(process.env.MV_STANDALONE === "1" ? { output: "standalone" } : {}),
  async headers() {
    const headers = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
    ];
    if (process.env.NODE_ENV === "production") headers.push({
      key: "Content-Security-Policy",
      value: "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; connect-src 'self'; frame-src 'self' blob:; worker-src 'self' blob:",
    });
    return [{ source: "/:path*", headers }];
  },
  transpilePackages: ["@medivault/health-domain"],
  devIndicators: false,
  async rewrites() {
    if (process.env.MV_STANDALONE === "1") return []; // Caddy sends /api directly to Nest.
    return [
      {
        source: "/api/v1/:path*",
        destination:
          (process.env.API_ORIGIN || "http://127.0.0.1:43189") +
          "/api/v1/:path*",
      },
    ];
  },
};
export default config;
