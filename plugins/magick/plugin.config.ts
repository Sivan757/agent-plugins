import type { PluginConfig } from "../../scripts/plugin-config";

export default {
  name: "magick",
  version: "0.2.0",
  description:
    "Image processing workflows combining ImageMagick transforms, Real-ESRGAN upscaling, and withoutbg background removal with alpha and DPI verification.",
  author: { name: "Agent Plugins" },
  keywords: [
    "image",
    "imagemagick",
    "magick",
    "real-esrgan",
    "upscale",
    "super-resolution",
    "withoutbg",
    "background-removal",
    "transparent-png",
    "mockup",
    "batch",
  ],
} satisfies PluginConfig;
