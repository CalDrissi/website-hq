import { forwardRef, useId } from "react";
import type { InputHTMLAttributes, ReactNode } from "react";
import { cx } from "../cx";

export interface InputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  id?: string;
  label?: ReactNode;
  /** Helper text below the field; styled as error when `invalid`. */
  hint?: ReactNode;
  invalid?: boolean;
}

/** Input — text field with optional label + hint, styled from `--ax-*` tokens. */
export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ id, label, hint, invalid = false, className, ...rest }, ref) => {
    const autoId = useId();
    const inputId = id ?? autoId;
    const hintId = hint ? `${inputId}-hint` : undefined;

    const field = (
      <input
        ref={ref}
        id={inputId}
        aria-invalid={invalid || undefined}
        aria-describedby={hintId}
        className={cx("ax-input", className)}
        {...rest}
      />
    );

    if (!label && !hint) return field;

    return (
      <div className="ax-field">
        {label && (
          <label htmlFor={inputId} className="ax-field__label">
            {label}
          </label>
        )}
        {field}
        {hint && (
          <span
            id={hintId}
            className={cx("ax-field__hint", invalid && "ax-field__hint--error")}
          >
            {hint}
          </span>
        )}
      </div>
    );
  }
);
Input.displayName = "Input";
