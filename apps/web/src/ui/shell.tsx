"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { findAction, signOutAction } from "@/app/actions";
import { Form } from "./forms";
import { ScanInput } from "./scan";

type Links = readonly (readonly [string, string])[];

export function Shell({ org, user, main, more, find, demo, children }: { org: string; user: string; main: Links; more: Links; find?: boolean; demo: boolean; children: ReactNode }) {
  const path = usePathname();
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => { menu.current?.removeAttribute("open"); }, [path]);
  const here = (href: string) => (href === "/" || href === "/portal" ? path === href : path.startsWith(href)) ? "page" as const : undefined;
  const link = ([href, name]: readonly [string, string]) => <Link key={href} href={href} aria-current={here(href)}>{name}</Link>;
  const leave = async () => {
    // Shared dock phones: do not leave the last person's pages behind.
    if ("caches" in window) for (const k of await caches.keys()) await caches.delete(k);
    await signOutAction();
  };
  return (
    <div className="shell">
      <a className="skip" href="#main">Skip to content</a>
      {demo && <p className="demo">Demo warehouse. Everything here is invented and resets by itself.</p>}
      <header className="top">
        <Link href={main[0]![0]} className="org">{org}</Link>
        {find && <Form action={findAction} className="find" aria-label="Find"><ScanInput name="code" label="Scan or type a label" hideLabel placeholder="Scan or type a pallet, position, lot or order" /></Form>}
        <details className="menu" ref={menu}>
          <summary>{more.length ? "More" : "Account"}</summary>
          <div>
            <div className="only-small">{more.map(link)}</div>
            <p>{user}</p>
            <button type="button" className="btn quiet" onClick={leave}>Sign out</button>
          </div>
        </details>
      </header>
      <nav aria-label="Main">
        {main.map(link)}
        {more.length > 0 && <div className="only-large">{more.map(link)}</div>}
      </nav>
      <main id="main" tabIndex={-1}>{children}</main>
    </div>
  );
}
