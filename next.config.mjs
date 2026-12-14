/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: 'dist',
  reactStrictMode: true,
  images: {
    unoptimized: true,
  },
  serverExternalPackages: ['mongoose', 'pdf-lib', 'pdfjs-dist', 'multer'],
};

export default nextConfig;
