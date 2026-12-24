import type { NextConfig } from 'next';

const config: NextConfig = {
  transpilePackages: ['@workforce/api', '@workforce/tokens', '@workforce/validation'],
  poweredByHeader: false,
};

export default config;
