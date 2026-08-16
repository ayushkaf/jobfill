/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Standalone output keeps the Phase 6 Docker image small.
  output: 'standalone',
  outputFileTracingRoot: new URL('..', import.meta.url).pathname,
  serverExternalPackages: ['@prisma/client', 'bcryptjs', 'nodemailer'],
};

export default nextConfig;
