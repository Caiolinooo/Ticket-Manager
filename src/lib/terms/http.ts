import { NextResponse } from 'next/server';
import { getSession, type SessionUser } from '@/lib/auth';
import { canAccessOperatorArea, isAdminRole } from '@/lib/permissions';

/** Qualquer usuário logado (operador ou funcionário). */
export async function requireUser(): Promise<{ user: SessionUser; operator: boolean; admin: boolean } | NextResponse> {
  const user = await getSession();
  if (!user) return NextResponse.json({ success: false, error: 'Faça login para continuar' }, { status: 401 });
  return { user, operator: canAccessOperatorArea(user), admin: isAdminRole(user.role) };
}

export const clientIp = (req: Request) => (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || req.headers.get('x-real-ip') || undefined;
