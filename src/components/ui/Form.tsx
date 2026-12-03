"use client";

import { useId, type InputHTMLAttributes } from "react";

/* Input — Figma 149:40 (label 14/18 medium · field h52 r12) */
export function TextField({
  label,
  error,
  className = "",
  ...rest
}: { label: string; error?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className={`flex flex-col gap-2 ${className}`}>
      <label htmlFor={id} className="text-[14px] leading-[18px] font-medium text-ink-2">
        {label}
      </label>
      <input
        id={id}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-e` : undefined}
        className={`h-[52px] w-full rounded-lg border bg-surface px-4 t-body-m text-ink outline-none transition-colors placeholder:text-ink-3 focus:border-[1.5px] focus:border-brand ${
          error ? "border-error" : "border-line"
        }`}
        {...rest}
      />
      {error && (
        <span id={`${id}-e`} className="t-cap text-error">
          {error}
        </span>
      )}
    </div>
  );
}
