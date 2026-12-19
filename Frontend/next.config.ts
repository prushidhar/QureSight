import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep the default for normal runs, while allowing a disposable build output
  // directory on Windows hosts where cloud-sync handles `.next` as a placeholder.
  distDir: process.env.QURESIGHT_NEXT_DIST_DIR || ".next",
  reactStrictMode: true,
  poweredByHeader: false,
  compress: true,
  async rewrites() {
    const backendUrl = process.env.BACKEND_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || 'https://quresight-backend.onrender.com';
    return [
      {
        source: '/auth/:path*',
        destination: `${backendUrl}/auth/:path*`,
      },
      {
        source: '/screenings/:path*',
        destination: `${backendUrl}/screenings/:path*`,
      },
      {
        source: '/notifications/:path*',
        destination: `${backendUrl}/notifications/:path*`,
      },
      {
        source: '/datasets/:path*',
        destination: `${backendUrl}/datasets/:path*`,
      },
      {
        source: '/benchmarks/:path*',
        destination: `${backendUrl}/benchmarks/:path*`,
      },
      {
        source: '/users/:path*',
        destination: `${backendUrl}/users/:path*`,
      },
      {
        source: '/admin/:path*',
        destination: `${backendUrl}/admin/:path*`,
      },
      {
        source: '/security/:path*',
        destination: `${backendUrl}/security/:path*`,
      },
      {
        source: '/research/:path*',
        destination: `${backendUrl}/research/:path*`,
      },
      {
        source: '/inference/:path*',
        destination: `${backendUrl}/inference/:path*`,
      },
    ];
  },
};

export default nextConfig;
