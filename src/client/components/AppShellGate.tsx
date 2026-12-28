'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import { GlidePathShell } from './GlidePathShell.tsx';

const PUBLIC_AUTH_PATHS = new Set(['/login', '/register', '/forgot-password', '/reset-password']);

export function AppShellGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isAuthPage = pathname ? PUBLIC_AUTH_PATHS.has(pathname) : false;

  if (isAuthPage) {
    return <>{children}</>;
  }

  return (
    <>
      <GlidePathShell />
      {children}
    </>
  );
}
