/** @type {import('next').NextConfig} */
const nextConfig = {
  // `npm run lan` passes this machine's Wi-Fi addresses so other devices can load the dev server.
  allowedDevOrigins: (process.env.LAN_HOSTS ?? "").split(",").filter(Boolean)
};

export default nextConfig;
