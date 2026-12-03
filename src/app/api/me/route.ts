import { currentUser } from "@/server/auth";
import { json, marketplaceOn, route } from "@/server/http";

/* The site Nav asks this on every (site) page; with the marketplace frozen it just says "anon" (no 404 noise). */
export const GET = route(async () => json({ user: marketplaceOn() ? await currentUser() : null }));
