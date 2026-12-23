/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingIncludes: {
    "/**": ["./public/map/*.geojson"],
  },
};

export default nextConfig;
