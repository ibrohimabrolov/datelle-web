import type { MetadataRoute } from "next";
import { SITE_URL } from "@/config/site";

/* floreal.uz = the studio landing (uz + ru) and its privacy page */
export default function sitemap(): MetadataRoute.Sitemap {
  const languages = { uz: `${SITE_URL}/`, ru: `${SITE_URL}/ru` };
  return [
    { url: `${SITE_URL}/`, changeFrequency: "weekly", priority: 1, alternates: { languages } },
    { url: `${SITE_URL}/ru`, changeFrequency: "weekly", priority: 0.9, alternates: { languages } },
    { url: `${SITE_URL}/maxfiylik`, changeFrequency: "yearly", priority: 0.2 },
  ];
}
