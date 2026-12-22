import { NextResponse } from 'next/server';
import { APP_VERSION } from '@/config/version';

// Always answer with the version that's actually deployed, never a cached one.
export const dynamic = 'force-dynamic';

/** Lets an open app tell whether a newer build is live (see AppRefresh). */
export function GET() {
  return NextResponse.json({ version: APP_VERSION }, { headers: { 'Cache-Control': 'no-store' } });
}
