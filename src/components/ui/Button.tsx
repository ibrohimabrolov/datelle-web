import type { ComponentProps } from "react";

/* Button — Figma 145:101. Type: Primary / Secondary / Ghost · Size: Lg 52 / Md 44 / Sm 34 */
type Variant = "primary" | "secondary" | "ghost";
type Size = "lg" | "md" | "sm";

const base =
  "inline-flex shrink-0 items-center justify-center gap-2 font-semibold whitespace-nowrap transition-colors duration-200 ease-[cubic-bezier(0.2,0,0,1)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-40";
const variants: Record<Variant, string> = {
  primary: "bg-brand text-white hover:bg-brand-hover active:bg-brand-pressed",
  secondary: "bg-surface text-ink border border-line hover:bg-surface-subtle",
  ghost: "text-brand hover:bg-brand-subtle",
};
const sizes: Record<Size, string> = {
  lg: "h-[52px] px-6 rounded-xl text-[16px] leading-5",
  md: "h-11 px-4 rounded-lg text-[14px] leading-[18px]",
  sm: "h-[34px] px-3 rounded-md text-[13px] leading-4",
};

export function buttonClass(variant: Variant = "primary", size: Size = "lg", extra = "") {
  return `${base} ${variants[variant]} ${sizes[size]} ${extra}`;
}

export function Button({ variant, size, className, ...rest }: { variant?: Variant; size?: Size } & ComponentProps<"button">) {
  return <button className={buttonClass(variant, size, className)} {...rest} />;
}
