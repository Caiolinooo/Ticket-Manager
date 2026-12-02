import React from 'react';
import type { PortalState } from './types';

const TONE = { DISMISSED: '#fb7185', DEACTIVATED: '#fbbf24', ABSENT: '#94a3b8' } as const;

export const personLabel = (p: PortalState | undefined | null) => {
  if (!p || p.state === 'ACTIVE') return null;
  if (p.state === 'DISMISSED') return `Desligado${p.dismissedAt ? ` em ${new Date(`${p.dismissedAt}T12:00:00`).toLocaleDateString('pt-BR')}` : ''}`;
  if (p.state === 'DEACTIVATED') return 'Desativado no Portal';
  return 'Fora do Portal';
};

/** Selo da situação do funcionário no Portal (desligado pelo RH, desativado ou sem cadastro). Ativo não mostra nada. */
export function PersonBadge({ person, className = '' }: { person: PortalState | undefined | null; className?: string }) {
  const label = personLabel(person);
  if (!label || !person || person.state === 'ACTIVE') return null;
  const tone = TONE[person.state];
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${className}`} style={{ color: tone, borderColor: `${tone}55`, background: `${tone}1a` }}>{label}</span>;
}
