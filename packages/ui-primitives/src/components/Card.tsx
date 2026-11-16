import { forwardRef } from "react";
import type { HTMLAttributes } from "react";
import { cx } from "../cx";

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** Adds hover lift + pointer affordance (matches mockup `.card:hover`). */
  interactive?: boolean;
}

/** Card — surface container, radius 10. Pass `interactive` for the hover lift. */
export const Card = forwardRef<HTMLDivElement, CardProps>(
  ({ interactive = false, className, ...rest }, ref) => (
    <div
      ref={ref}
      className={cx("ax-card", interactive && "ax-card--interactive", className)}
      {...rest}
    />
  )
);
Card.displayName = "Card";

export type CardBodyProps = HTMLAttributes<HTMLDivElement>;

/** Padded content region inside a Card. */
export const CardBody = forwardRef<HTMLDivElement, CardBodyProps>(
  ({ className, ...rest }, ref) => (
    <div ref={ref} className={cx("ax-card__body", className)} {...rest} />
  )
);
CardBody.displayName = "CardBody";
