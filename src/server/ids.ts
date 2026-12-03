import { createHash } from "node:crypto";

/* Small shared server helpers: id validation and hashing */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");
