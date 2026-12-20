import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDocFromServer,
  Timestamp,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { getStorage, ref, uploadBytesResumable, getDownloadURL } from 'firebase/storage';
import firebaseConfig from '../firebase-applet-config.json';

export const BOOTSTRAP_ADMIN_EMAIL = 'brofacts483@gmail.com';
export const FIRESTORE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

// CRITICAL: Connect explicitly to the shared named Firestore database, never (default)
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function parseFirestoreErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  try {
    const parsed = JSON.parse(raw) as Partial<FirestoreErrorInfo>;
    if (parsed && typeof parsed.error === 'string') {
      return `${parsed.error}${parsed.path ? ` (${parsed.path})` : ''}`;
    }
  } catch {
    // Plain error message
  }
  return raw;
}

let connectionTested = false;
export async function testConnection(): Promise<void> {
  if (connectionTested) return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Firestore client is offline. Verify Firebase configuration and database ID.');
    }
  }
}

const DOC_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

export function isValidDocId(id: string, maxLen = 128): boolean {
  return id.length > 0 && id.length <= maxLen && DOC_ID_REGEX.test(id);
}

export function makeSafeId(prefix: string): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'doc';
  const rand = Math.random().toString(36).slice(2, 10);
  const id = `${cleanPrefix}_${Date.now()}_${rand}`;
  return id.slice(0, 128);
}

export function makeCompositeId(partA: string, partB: string): string {
  const a = partA.replace(/[^a-zA-Z0-9_-]/g, '_');
  const b = partB.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${a}_${b}`.slice(0, 256);
}

export function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      clean[k] = v;
    }
  }
  return clean;
}

/** Write an immutable auditLog document with STRICT keys only: id, actorUid, action, targetPath, createdAt */
export async function writeAuditLog(action: string, targetPath: string): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const id = makeSafeId('audit');
  const logRef = doc(db, 'auditLogs', id);
  try {
    await setDoc(logRef, {
      id,
      actorUid: uid,
      action: action.slice(0, 200),
      targetPath: targetPath.slice(0, 256),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    console.error('Audit log write failed:', error);
  }
}

export function buildAuditLogPayload(action: string, targetPath: string): {
  id: string;
  data: {
    id: string;
    actorUid: string;
    action: string;
    targetPath: string;
    createdAt: ReturnType<typeof serverTimestamp>;
  };
} {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('No authenticated admin user for audit log');
  const id = makeSafeId('audit');
  return {
    id,
    data: {
      id,
      actorUid: uid,
      action: action.slice(0, 200),
      targetPath: targetPath.slice(0, 256),
      createdAt: serverTimestamp(),
    },
  };
}

export async function uploadAsset(
  folder: 'tournaments' | 'banners',
  file: File,
  onProgress?: (percent: number) => void
): Promise<string> {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60);
  const path = `${folder}/${Date.now()}_${safeName}`;
  const storageRef = ref(storage, path);

  return new Promise((resolve, reject) => {
    const task = uploadBytesResumable(storageRef, file, {
      contentType: file.type || 'image/jpeg',
    });
    task.on(
      'state_changed',
      (snap) => {
        if (onProgress && snap.totalBytes > 0) {
          onProgress(Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
        }
      },
      (err) => reject(err),
      async () => {
        try {
          const url = await getDownloadURL(task.snapshot.ref);
          resolve(url);
        } catch (err) {
          reject(err);
        }
      }
    );
  });
}

export function formatCurrency(amount: number | undefined | null, symbol = 'PKR'): string {
  const num = Number.isFinite(Number(amount)) ? Number(amount) : 0;
  return `${symbol} ${num.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

export function formatTimestamp(ts?: Timestamp | Date | null, includeTime = true): string {
  if (!ts) return '—';
  const date = ts instanceof Timestamp ? ts.toDate() : ts instanceof Date ? ts : null;
  if (!date || Number.isNaN(date.getTime())) return '—';
  if (includeTime) {
    return date.toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return date.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function toDatetimeLocalValue(ts?: Timestamp | Date | null): string {
  if (!ts) return '';
  const date = ts instanceof Timestamp ? ts.toDate() : ts;
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

export function exportCsv(filename: string, headers: string[], rows: (string | number | undefined | null)[][]): void {
  const escape = (val: string | number | undefined | null): string => {
    const str = val === null || val === undefined ? '' : String(val);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
