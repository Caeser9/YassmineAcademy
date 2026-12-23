import { join } from 'node:path';
import type { NextConfig } from 'next';
const nextConfig: NextConfig = {
  // Production image only (see the Dockerfile): a folder that runs without the rest of the repository.
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' as const, outputFileTracingRoot: join(__dirname, '../..') } : {}),
  transpilePackages: ['@yassmine/shared'],
  allowedDevOrigins: ['10.214.108.177', '192.168.0.176', 'localhost', '127.0.0.1'],
  // Kept out of search engines: nothing useful there without an account or a personal link.
  async headers() {
    return ['/login', '/forgot-password', '/reset-password', '/verify-email', '/onboarding/:path*', '/dashboard/:path*', '/teacher/:path*']
      .map((source) => ({ source, headers: [{ key: 'X-Robots-Tag', value: 'noindex' }] }));
  },
  async rewrites() {
    return [{ source: '/api/:path*', destination: 'http://127.0.0.1:4100/:path*' }];
  },
};
export default nextConfig;
