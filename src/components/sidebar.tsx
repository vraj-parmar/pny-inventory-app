"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { Icon } from "@/components/icons";
import type { NavItem } from "@/lib/nav";
import { isActive } from "@/lib/nav";

/** Desktop navigation. Full list — no overflow menu at this width. */
export function Sidebar({ items }: { items: NavItem[] }) {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Main"
      className="hidden w-60 shrink-0 border-r border-line bg-surface md:block"
    >
      <div className="sticky top-0 flex h-dvh flex-col">
        <div className="flex items-center gap-2.5 px-5 py-5">
          <span
            aria-hidden="true"
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand text-xs font-bold text-white"
          >
            PNY
          </span>
          <span className="text-sm font-semibold text-ink">Inventory</span>
        </div>

        <ul className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-6">
          {items.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-11 items-center gap-3 rounded-[--radius-control] px-3 text-sm font-medium transition-colors ${
                    active
                      ? "bg-brand-soft text-brand"
                      : "text-ink-soft hover:bg-surface-sunken hover:text-ink"
                  }`}
                >
                  <Icon name={item.icon} className="h-5 w-5 shrink-0" />
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}
