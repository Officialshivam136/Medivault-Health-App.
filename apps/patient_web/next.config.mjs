const config = {
  transpilePackages: ["@medivault/health-domain"],
  devIndicators: false,
  async rewrites() {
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
