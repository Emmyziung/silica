"use client";

import { useRef } from "react";

const sections = [
  { href: "#results", label: "How it works" },
  { href: "#credits", label: "Credits" },
  { href: "#school-websites", label: "School websites" },
] as const;

export function SiteNavigation() {
  const menu = useRef<HTMLDetailsElement>(null);
  const toggle = useRef<HTMLElement>(null);

  return (
    <>
      <nav className="hidden items-center gap-8 md:flex" aria-label="Main navigation">
        {sections.map(({ href, label }) => (
          <a key={href} href={href} className="nav-link">{label}</a>
        ))}
      </nav>
      <details
        ref={menu}
        className="mobile-menu md:hidden"
        onKeyDown={(event) => {
          if (event.key === "Escape" && menu.current?.open) {
            menu.current.open = false;
            toggle.current?.focus();
          }
        }}
      >
        <summary ref={toggle} className="menu-toggle">
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none">
            <path d="M3 6h14M3 10h14M3 14h14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          Menu
        </summary>
        <nav className="menu-panel" aria-label="Mobile navigation">
          {sections.map(({ href, label }) => (
            <a
              key={href}
              href={href}
              className="nav-link"
              onClick={() => {
                if (menu.current) menu.current.open = false;
              }}
            >
              {label}
            </a>
          ))}
        </nav>
      </details>
    </>
  );
}
