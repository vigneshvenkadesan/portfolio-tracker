/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: 'dist',
  reactStrictMode: true,
  images: {
    unoptimized: true,
  },
  serverExternalPackages: ['mongoose', 'pdf-lib', 'pdfjs-dist'],
  outputFileTracingIncludes: {
    '/api/cams/extract': ['./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs'],
  },
  outputFileTracingExcludes: {
    '*': ['./.data/**', './.env*'],
  },
  async headers() {
    return [
      {
        source: '/api/:path*',
        headers: [{ key: 'Cache-Control', value: 'no-store, max-age=0' }],
      },
    ];
  },
};

export default nextConfig;
