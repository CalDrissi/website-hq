import { forwardRef } from "react";
import type { ButtonHTMLAttributes } from "react";
import { cx } from "../cx";

export type ButtonVariant = "default" | "primary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

/** Button — styled from `--ax-*` tokens. Primary uses the near-black accent. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = "default", size = "md", className, type, ...rest }, ref) => (
    <button
      ref={ref}
      type={type ?? "button"}
      className={cx(
        "ax-btn",
        variant !== "default" && `ax-btn--${variant}`,
        size === "sm" && "ax-btn--sm",
        className
      )}
      {...rest}
    />
  )
);
Button.displayName = "Button";
