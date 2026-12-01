import { NextResponse } from 'next/server';
import { getSession, type SessionUser } from '@/lib/auth';
import { canAccessOperatorArea, isAdminRole } from '@/lib/permissions';

export async function requireOperator(): Promise<{ user: SessionUser; admin: boolean } | NextResponse> {
  const user = await getSession();
  if (!user || !canAccessOperatorArea(user)) {
    return NextResponse.json({ success: false, error: 'Acesso negado' }, { status: 403 });
  }
  return { user, admin: isAdminRole(user.role) };
}

export const fail = (e: unknown, status = 500) =>
  NextResponse.json({ success: false, error: e instanceof Error ? e.message : String(e) }, { status });
