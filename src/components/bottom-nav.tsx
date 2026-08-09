"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { Icon } from "@/components/icons";
import type { NavItem } from "@/lib/nav";
import { isActive } from "@/lib/nav";

/**
 * Mobile navigation (docs/14-ui-and-navigation.md).
 *
 * Fixed to the BOTTOM of the viewport, deliberately: the top of a phone screen
 * is out of thumb reach, and this app is used one-handed while holding
 * something else.
 */
export function BottomNav({
  bar,
  overflow,
}: {
  bar: NavItem[];
  overflow: NavItem[];
}) {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);

  // Close the sheet on navigation, otherwise it hangs over the new page.
  useEffect(() => {
    setMoreOpen(false);
  }, [pathname]);

  const hasOverflow = overflow.length > 0;
  const overflowActive = overflow.some((item) => isActive(pathname, item.href));

  return (
    <>
      {moreOpen && hasOverflow && (
        <div className="fixed inset-0 z-40 md:hidden">
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setMoreOpen(false)}
            className="absolute inset-0 bg-ink/40"
          />
          <div className="absolute inset-x-0 bottom-0 rounded-t-[--radius-card] border-t border-line bg-surface pb-[calc(4.5rem+env(safe-area-inset-bottom))] shadow-lg">
            <div className="mx-auto mt-3 h-1 w-10 rounded-full bg-line-strong" />
            <nav className="p-3">
              <ul className="grid grid-cols-2 gap-2">
                {overflow.map((item) => (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={isActive(pathname, item.href) ? "page" : undefined}
                      className={`flex min-h-14 items-center gap-3 rounded-[--radius-control] border px-3 text-sm font-medium ${
                        isActive(pathname, item.href)
                          ? "border-brand bg-brand-soft text-brand"
                          : "border-line bg-surface text-ink"
                      }`}
                    >
                      <Icon name={item.icon} className="h-5 w-5 shrink-0" />
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
        </div>
      )}

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-50 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <ul className="flex">
          {bar.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <li key={item.href} className="flex-1">
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-16 flex-col items-center justify-center gap-1 px-1 text-[0.6875rem] font-medium ${
                    active ? "text-brand" : "text-ink-soft"
                  }`}
                >
                  <Icon name={item.icon} className="h-6 w-6" />
                  {item.shortLabel}
                </Link>
              </li>
            );
          })}

          {hasOverflow && (
            <li className="flex-1">
              <button
                type="button"
                onClick={() => setMoreOpen((open) => !open)}
                aria-expanded={moreOpen}
                className={`flex min-h-16 w-full flex-col items-center justify-center gap-1 px-1 text-[0.6875rem] font-medium ${
                  moreOpen || overflowActive ? "text-brand" : "text-ink-soft"
                }`}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.8}
                  strokeLinecap="round"
                  className="h-6 w-6"
                >
                  <path d="M4 7h16M4 12h16M4 17h16" />
                </svg>
                More
              </button>
            </li>
          )}
        </ul>
      </nav>
    </>
  );
}
