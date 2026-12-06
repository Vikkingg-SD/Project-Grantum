import { create } from 'zustand';
import type { OutputKind, ProjectKind } from '@/types/workspace';
import type { DraftSection } from '@/utils/drafting';
import type { WorkSlotBudgetRecord } from '@/utils/budget';

export const PENDING_DRAFT_PREFIX = 'grantum.pendingDraft.v1:';

export type PendingSyncStatus = 'unsaved' | 'syncing' | 'conflict';

export interface PendingDraftSnapshot {
  sections: DraftSection[];
  outputs: OutputKind[];
  templateKind?: ProjectKind;
  templateApplied?: boolean;
  removedCatalogSections: string[];
  exportDocument: string;
  budgetRecord?: WorkSlotBudgetRecord;
}

export interface PendingDraftRecord {
  uid: string;
  attemptId: string;
  slotKey: string;
  baseVersion: number;
  updatedAt: string;
  commitSummary: string;
  status: PendingSyncStatus;
  lastError: string;
  isConflict: boolean;
  snapshot: PendingDraftSnapshot;
}

interface PendingSyncState {
  activeUid: string;
  entries: Record<string, PendingDraftRecord>;
  setActiveUid: (uid: string) => void;
  hydratePendingForUser: (uid: string) => Record<string, PendingDraftRecord>;
  savePending: (record: PendingDraftRecord) => void;
  markSyncing: (attemptId: string) => void;
  markError: (attemptId: string, message: string, isConflict?: boolean) => void;
  clearPending: (attemptId: string, uidOverride?: string) => void;
  clearAllForUser: (uid?: string) => void;
}

function storageKey(uid: string, attemptId: string): string {
  return `${PENDING_DRAFT_PREFIX}${uid}:${attemptId}`;
}

function readStorage(key: string): PendingDraftRecord | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingDraftRecord;
    if (
      !parsed ||
      typeof parsed.uid !== 'string' ||
      typeof parsed.attemptId !== 'string' ||
      typeof parsed.slotKey !== 'string' ||
      typeof parsed.baseVersion !== 'number' ||
      !parsed.snapshot
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeStorage(record: PendingDraftRecord): void {
  if (typeof window === 'undefined' || !window.localStorage || !record.uid) return;
  try {
    window.localStorage.setItem(storageKey(record.uid, record.attemptId), JSON.stringify(record));
  } catch {
    // Ignore storage quota or private-mode restrictions; in-memory entry remains active.
  }
}

function removeStorage(uid: string, attemptId: string): void {
  if (typeof window === 'undefined' || !window.localStorage || !uid) return;
  try {
    window.localStorage.removeItem(storageKey(uid, attemptId));
  } catch {
    // Ignore storage quota or privacy restrictions.
  }
}

function removeAllUserKeys(uid: string): void {
  if (typeof window === 'undefined' || !window.localStorage || !uid) return;
  try {
    const prefix = `${PENDING_DRAFT_PREFIX}${uid}:`;
    const toRemove: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key && key.startsWith(prefix)) {
        toRemove.push(key);
      }
    }
    for (const key of toRemove) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage restrictions.
  }
}

export function loadPendingDraftsFromStorage(uid: string): Record<string, PendingDraftRecord> {
  const collected: Record<string, PendingDraftRecord> = {};
  if (!uid || typeof window === 'undefined' || !window.localStorage) return collected;
  try {
    const prefix = `${PENDING_DRAFT_PREFIX}${uid}:`;
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (!key || !key.startsWith(prefix)) continue;
      const parsed = readStorage(key);
      if (parsed && parsed.uid === uid) {
        collected[parsed.attemptId] = parsed;
      }
    }
  } catch {
    // Ignore storage access errors.
  }
  return collected;
}

export const usePendingSyncStore = create<PendingSyncState>((set, get) => ({
  activeUid: '',
  entries: {},

  setActiveUid: (uid) => set({ activeUid: uid }),

  hydratePendingForUser: (uid) => {
    const entries = loadPendingDraftsFromStorage(uid);
    set({ activeUid: uid, entries });
    return entries;
  },

  savePending: (record) => {
    writeStorage(record);
    set((state) => ({
      activeUid: record.uid || state.activeUid,
      entries: {
        ...state.entries,
        [record.attemptId]: record,
      },
    }));
  },

  markSyncing: (attemptId) => {
    set((state) => {
      const current = state.entries[attemptId];
      if (!current) return state;
      const next: PendingDraftRecord = { ...current, status: 'syncing' };
      writeStorage(next);
      return {
        entries: {
          ...state.entries,
          [attemptId]: next,
        },
      };
    });
  },

  markError: (attemptId, message, isConflict = false) => {
    set((state) => {
      const current = state.entries[attemptId];
      if (!current) return state;
      const next: PendingDraftRecord = {
        ...current,
        status: isConflict ? 'conflict' : 'unsaved',
        lastError: message,
        isConflict,
        updatedAt: new Date().toISOString(),
      };
      writeStorage(next);
      return {
        entries: {
          ...state.entries,
          [attemptId]: next,
        },
      };
    });
  },

  clearPending: (attemptId, uidOverride) => {
    const uid = uidOverride ?? get().entries[attemptId]?.uid ?? get().activeUid;
    if (uid) removeStorage(uid, attemptId);
    set((state) => {
      if (!(attemptId in state.entries)) return state;
      const next = { ...state.entries };
      delete next[attemptId];
      return { entries: next };
    });
  },

  clearAllForUser: (uid) => {
    const targetUid = uid || get().activeUid;
    if (targetUid) {
      removeAllUserKeys(targetUid);
    }
    set({ activeUid: '', entries: {} });
  },
}));
