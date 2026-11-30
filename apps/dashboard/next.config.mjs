/** Static export: the dashboard runs entirely in the browser on synthetic data. */
const nextConfig = {
  output: 'export',
  basePath: process.env.DASHBOARD_BASE_PATH || '',
  images: { unoptimized: true },
  transpilePackages: ['@hvac-plus/engine'],
  reactStrictMode: true,
  eslint: { ignoreDuringBuilds: true }, // linted from the repo root
};
export default nextConfig;
