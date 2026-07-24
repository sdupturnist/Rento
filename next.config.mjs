/** @type {import('next').NextConfig} */

// 'unsafe-eval' is only needed for Next's dev-mode (webpack/Turbopack HMR, eval-based source
// maps) — production bundles don't require it, so it's dropped there. 'unsafe-inline' for
// script-src and style-src stays in both: Next.js injects an inline hydration <script> and this
// app uses inline style={{...}} widely, and removing either without a nonce-based CSP (a much
// larger change touching middleware + every page) would break the app outright. object-src/
// base-uri have no legitimate use here and are safe to lock down unconditionally.
const scriptSrc = process.env.NODE_ENV === 'production'
    ? "script-src 'self' 'unsafe-inline';"
    : "script-src 'self' 'unsafe-eval' 'unsafe-inline';";

const securityHeaders = [
    {
        key: 'X-Frame-Options',
        value: 'DENY'
    },
    {
        key: 'X-Content-Type-Options',
        value: 'nosniff'
    },
    {
        key: 'Referrer-Policy',
        value: 'strict-origin-when-cross-origin'
    },
    {
        key: 'Strict-Transport-Security',
        value: 'max-age=63072000; includeSubDomains; preload'
    },
    {
        key: 'Content-Security-Policy',
        value: `default-src 'self'; ${scriptSrc} style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https: http:; font-src 'self' data:; connect-src 'self' wss: https: http:; object-src 'none'; base-uri 'self';`
    }
];

const nextConfig = {
    eslint: {
        ignoreDuringBuilds: true,
    },
    typescript: {
        ignoreBuildErrors: true,
    },
    async headers() {
        return [
            {
                source: '/(.*)',
                headers: securityHeaders,
            },
        ];
    },
};

export default nextConfig;
