/** @type {import('next').NextConfig} */
const nextConfig = {
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
 
  // Script del puente de lectura (spec 2026-12-17, 6.3): lo carga la pestaña de Indumix con su huella (SRI con
  // crossorigin), así que necesita CORS para ese origen. Sin caché: el marcador pide la versión exacta.
  async headers() {
    const origen = (process.env.PUENTE_ORIGENES || "http://192.168.0.10").split(",")[0].trim()
    return [
      {
        source: "/puente/:path*",
        headers: [
          { key: "Access-Control-Allow-Origin", value: origen },
          { key: "Vary", value: "Origin" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
    ]
  },
}

export default nextConfig
