import { useState } from "react";
import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "../cx";

export interface TabItem {
  id: string;
  label: ReactNode;
  disabled?: boolean;
}

export interface TabsProps extends Omit<HTMLAttributes<HTMLDivElement>, "onChange"> {
  items: TabItem[];
  /** Controlled selected id. Omit for uncontrolled use. */
  value?: string;
  /** Initial selected id when uncontrolled (defaults to first item). */
  defaultValue?: string;
  onChange?: (id: string) => void;
}

/** Tabs — segmented control. Works controlled (`value`) or uncontrolled. */
export function Tabs({
  items,
  value,
  defaultValue,
  onChange,
  className,
  ...rest
}: TabsProps) {
  const isControlled = value !== undefined;
  const [internal, setInternal] = useState<string>(
    defaultValue ?? items[0]?.id ?? ""
  );
  const active = isControlled ? value : internal;

  const select = (id: string) => {
    if (!isControlled) setInternal(id);
    onChange?.(id);
  };

  return (
    <div role="tablist" className={cx("ax-tabs", className)} {...rest}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={active === item.id}
          disabled={item.disabled}
          className="ax-tabs__tab"
          onClick={() => select(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
