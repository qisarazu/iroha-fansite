const path = require('path');

/**
 * @type {import('next').NextConfig}
 */
module.exports = {
  reactStrictMode: true,
  devIndicators: process.env.PLAYWRIGHT_TEST ? false : undefined,
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'i.ytimg.com',
        pathname: '/vi/**',
      },
    ],
  },
  sassOptions: {
    loadPaths: [path.join(__dirname, 'src/styles')],
  },
  async redirects() {
    return [
      {
        source: '/singing-streams/search',
        destination: '/singing-streams',
        permanent: true,
      },
    ];
  },
};

const { withSentryConfig } = require('@sentry/nextjs/config');

module.exports = withSentryConfig(module.exports, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  silent: !process.env.CI,
  widenClientFileUpload: true,
  bundleSizeOptimizations: {
    excludeDebugStatements: true,
  },
  webpack: {
    automaticVercelMonitors: true,
  },
});
