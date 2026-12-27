/** @type {import('next').NextConfig} */
const API_INTERNAL_URL = process.env.FMC_API_INTERNAL_URL || "http://localhost:4100";

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  output: "standalone",
  async rewrites() {
    // Same-origin convenience proxy: /api/* on the web origin is forwarded to
    // the API. The browser client uses NEXT_PUBLIC_API_URL directly by default.
    return [
      {
        source: "/api/:path*",
        destination: `${API_INTERNAL_URL}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
