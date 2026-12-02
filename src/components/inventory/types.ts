export type Values = Record<string, string>;
export type Diff = Record<string, { from: string; to: string }>;

export interface Item {
  id: string; sheet: string; rowKey: string; type: string; brand: string; model: string; serial: string;
  assetName: string; assignedTo: string; status: string; location: string; data: Values; updatedAt: string;
}

export interface Change {
  id: string; itemId: string | null; sheet: string; itemLabel: string; action: 'CREATE' | 'UPDATE' | 'DELETE';
  diff: Diff; source: 'DASHBOARD' | 'SPREADSHEET'; status: 'PENDING' | 'APPLIED' | 'REJECTED' | 'OVERRIDDEN';
  authorName: string; decidedBy?: string | null; decidedAt?: string | null; note?: string | null; createdAt: string;
}

export interface SyncInfo { at: number; created: number; updated: number; deleted: number; total: number }
