/** @type {import('next').NextConfig} */
const nextConfig = {
	eslint: {
		ignoreDuringBuilds: true,
	},
	transpilePackages: ["@tag-manager/ui", "@tag-manager/core"],
};

export default nextConfig;
