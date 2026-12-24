/** @type {import('next').NextConfig} */

// 开发期 Next 的热更新要用 eval，生产不需要
const isDev = process.env.NODE_ENV !== "production";

const nextConfig = {
  // 别告诉别人我们用什么框架
  poweredByHeader: false,
  outputFileTracingIncludes: {
    "/**": ["./public/map/*.geojson"],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "geolocation=(), microphone=(), camera=()" },
          {
            // 内容安全策略：只允许本站的东西。
            // 地图瓦片走同域 /tiles、高德走同域 /api/geocode、字形走同域 /font，
            // 所以 connect-src 只要 'self' 就行（不用放开外部域名）。
            // script/style 还得带 'unsafe-inline'：Next 的 hydration 脚本是内联的。
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "img-src 'self' data: blob:",
              "media-src 'self' blob:",
              "font-src 'self'",
              "style-src 'self' 'unsafe-inline'",
              `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
              "connect-src 'self'",
              "worker-src 'self' blob:",
              "object-src 'none'",
              "frame-ancestors 'none'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join("; "),
          },
        ],
      },
    ];
  },
};

export default nextConfig;
