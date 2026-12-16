"use client";

import { useEffect, useRef, useState } from "react";

interface PasswordInputProps {
  id: string;
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: "current-password" | "new-password";
  required?: boolean;
  minLength?: number;
  helperText?: string;
  testId?: string;
}

export function PasswordInput({
  id,
  name,
  label,
  value,
  onChange,
  autoComplete,
  required = true,
  minLength,
  helperText,
  testId,
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const helpId = helperText ? `${id}-help` : undefined;

  useEffect(() => {
    const el = inputRef.current;
    if (el && el.value && el.value !== value) {
      onChange(el.value);
    }
    // Only sync pre-hydration DOM value once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm font-semibold">
          {label}
          {required ? <span aria-hidden="true"> *</span> : null}
        </label>
        <button
          type="button"
          onClick={() => setVisible((prev) => !prev)}
          aria-pressed={visible}
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          className="text-xs font-medium underline ic-muted hover:text-[var(--fg-primary)] py-1 px-2"
        >
          {visible ? "Hide" : "Show"}
        </button>
      </div>
      <input
        ref={inputRef}
        id={id}
        name={name}
        type={visible ? "text" : "password"}
        autoComplete={autoComplete}
        required={required}
        minLength={minLength}
        defaultValue={value}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby={helpId}
        className="ic-input"
        data-testid={testId}
      />
      {helperText ? (
        <p id={helpId} className="text-xs ic-muted">
          {helperText}
        </p>
      ) : null}
    </div>
  );
}
