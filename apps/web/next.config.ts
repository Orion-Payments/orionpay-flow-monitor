import type { NextConfig } from "next";
import path from "path";
import dotenv from "dotenv";

// Load root .env so NEXT_PUBLIC_API_URL is picked up from monorepo root
dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000",
  },
};

export default nextConfig;
