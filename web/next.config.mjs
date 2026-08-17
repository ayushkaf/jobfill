import { fileURLToPath } from 'node:url';

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Standalone output keeps the Phase 6 Docker image small.
  output: 'standalone',
  // fileURLToPath, not .pathname: on Windows .pathname yields
  // '/D:/OneDrive/Desktop/AUTO%20JOB%20APPLY/' — a leading slash and a
  // percent-encoded space, neither of which is a real path.
  outputFileTracingRoot: fileURLToPath(new URL('..', import.meta.url)),
  serverExternalPackages: ['@prisma/client', 'bcryptjs', 'nodemailer'],

  // Do not advertise the framework and version to a scanner.
  poweredByHeader: false,

  /**
   * The STATIC security headers. CSP is not here — it needs a per-request
   * nonce, so middleware owns it. HSTS is not here either: it belongs to
   * whatever actually terminates TLS, and emitting it from an app that may be
   * reached over plain http on a staging box would pin browsers to https for a
   * hostname that does not serve it.
   */
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-DNS-Prefetch-Control', value: 'off' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
          },
        ],
      },
    ];
  },
};

export default nextConfig;
