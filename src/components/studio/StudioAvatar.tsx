/* Figma DataDisplay/Avatar Type=studio: the studio's own logo, or the default 3D bouquet */
export function StudioAvatar({ logo, size = 40 }: { logo?: string | null; size?: number }) {
  // eslint-disable-next-line @next/next/no-img-element -- private, auth-gated image (next/image can't forward the session) or a static 80px WebP
  return <img className="ds-avatar" data-logo={logo ? "" : undefined} src={logo || "/studio/3d/guldasta.webp"} alt="" width={size} height={size} />;
}
