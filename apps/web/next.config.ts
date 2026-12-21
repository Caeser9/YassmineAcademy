import { join } from 'node:path';
import type { NextConfig } from 'next';
const nextConfig: NextConfig = {
  // Production image only (see the Dockerfile): a folder that runs without the rest of the repository.
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' as const, outputFileTracingRoot: join(__dirname, '../..') } : {}),
  transpilePackages: ['@yassmine/shared'],
  allowedDevOrigins: ['10.214.108.177', '192.168.0.176', 'localhost', '127.0.0.1'],
  async rewrites() {
    return [{ source: '/api/:path*', destination: 'http://127.0.0.1:4100/:path*' }];
  },
};
export default nextConfig;
