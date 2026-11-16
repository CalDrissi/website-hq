import { forwardRef } from "react";
import type { HTMLAttributes, TableHTMLAttributes } from "react";
import { cx } from "../cx";

export interface TableProps extends TableHTMLAttributes<HTMLTableElement> {
  /** Highlight rows on hover. */
  hover?: boolean;
}

/**
 * Table — styled `<table>`. Use with standard `<thead>/<tbody>/<tr>` plus the
 * `<Th>/<Td>/<Tr>` helpers (or plain elements; the CSS targets them either way).
 */
export const Table = forwardRef<HTMLTableElement, TableProps>(
  ({ hover = false, className, ...rest }, ref) => (
    <table
      ref={ref}
      className={cx("ax-table", hover && "ax-table--hover", className)}
      {...rest}
    />
  )
);
Table.displayName = "Table";

export interface TrProps extends HTMLAttributes<HTMLTableRowElement> {
  /** Draws the accent selection bar (matches mockup `tr.sel`). */
  selected?: boolean;
}

/** Table row with optional `selected` state. */
export const Tr = forwardRef<HTMLTableRowElement, TrProps>(
  ({ selected, className, ...rest }, ref) => (
    <tr
      ref={ref}
      data-selected={selected ? "true" : undefined}
      className={className}
      {...rest}
    />
  )
);
Tr.displayName = "Tr";

export type ThProps = HTMLAttributes<HTMLTableCellElement>;
export const Th = forwardRef<HTMLTableCellElement, ThProps>((props, ref) => (
  <th ref={ref} {...props} />
));
Th.displayName = "Th";

export type TdProps = HTMLAttributes<HTMLTableCellElement>;
export const Td = forwardRef<HTMLTableCellElement, TdProps>((props, ref) => (
  <td ref={ref} {...props} />
));
Td.displayName = "Td";
