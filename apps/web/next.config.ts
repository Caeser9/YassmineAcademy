import type { NextConfig } from 'next';
const nextConfig: NextConfig = {
  transpilePackages: ['@yassmine/shared'],
  allowedDevOrigins: ['10.214.108.177', '192.168.0.176', 'localhost', '127.0.0.1'],
  async rewrites() {
    return [{ source: '/api/:path*', destination: 'http://127.0.0.1:4100/:path*' }];
  },
};
export default nextConfig;
