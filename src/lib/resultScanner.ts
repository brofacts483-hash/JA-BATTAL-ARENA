import { collection, documentId, getDocs, limit, query, where } from 'firebase/firestore';
import { db, uploadAsset } from './firebase';
import type { Registration, ResultOutcome, Tournament, UserProfile } from '../types/firestore';

export interface JoinedPlayerContext {
  userId: string;
  playerName: string;
  freeFireIgn: string;
  freeFireUid: string;
  teamName: string;
}

export interface DetectedResultEntry {
  matchedUserId: string;
  detectedIgn: string;
  detectedFfUid: string;
  position: number;
  kills: number;
  outcome: ResultOutcome;
  confidence: 'high' | 'medium' | 'low';
}

export interface AnalyzeScreenshotResponse {
  summary: string;
  entries: DetectedResultEntry[];
  durationMs: number;
  screenshotUrl?: string;
  screenshotUrlPromise?: Promise<string | undefined>;
}

const VALID_OUTCOMES = new Set<ResultOutcome>([
  'pending',
  'winner',
  'runner_up',
  'eliminated',
  'disqualified',
]);

export function fileToBase64(file: File): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (commaIdx === -1) {
        reject(new Error('Failed to read image file.'));
        return;
      }
      const header = result.slice(0, commaIdx);
      const mimeMatch = header.match(/data:([^;]+);base64/i);
      resolve({
        base64: result.slice(commaIdx + 1),
        mimeType: mimeMatch?.[1] || file.type || 'image/png',
      });
    };
    reader.onerror = () => reject(new Error('Unable to read image file.'));
    reader.readAsDataURL(file);
  });
}

async function compressImageForScan(file: File): Promise<{ base64: string; mimeType: string }> {
  // Skip canvas work if the file is already a small JPEG/WEBP
  if (
    file.size <= 350 * 1024 &&
    (file.type === 'image/jpeg' || file.type === 'image/webp')
  ) {
    return fileToBase64(file);
  }

  try {
    let width = 0;
    let height = 0;
    let drawSource: CanvasImageSource;
    let cleanup: () => void = () => {};

    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(file);
      width = bitmap.width;
      height = bitmap.height;
      drawSource = bitmap;
      cleanup = () => bitmap.close();
    } else {
      const objUrl = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode failed.'));
        el.src = objUrl;
      });
      width = img.naturalWidth || img.width;
      height = img.naturalHeight || img.height;
      drawSource = img;
      cleanup = () => URL.revokeObjectURL(objUrl);
    }

    try {
      if (width <= 0 || height <= 0) {
        return fileToBase64(file);
      }

      const aspect = width / height;
      const isTallOrWide = aspect > 1.8 || aspect < 0.56;
      const maxDim = isTallOrWide ? 1600 : 1280;
      const longest = Math.max(width, height);
      const scale = longest > maxDim ? maxDim / longest : 1;
      const targetW = Math.max(1, Math.round(width * scale));
      const targetH = Math.max(1, Math.round(height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return fileToBase64(file);

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(drawSource, 0, 0, targetW, targetH);

      const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx === -1) return fileToBase64(file);
      return {
        base64: dataUrl.slice(commaIdx + 1),
        mimeType: 'image/jpeg',
      };
    } finally {
      cleanup();
    }
  } catch {
    return fileToBase64(file);
  }
}

export async function loadJoinedPlayersContext(
  tournamentId: string
): Promise<JoinedPlayerContext[]> {
  if (!tournamentId) return [];
  const regSnap = await getDocs(
    query(collection(db, 'registrations'), where('tournamentId', '==', tournamentId), limit(200))
  );
  const regs = regSnap.docs
    .map((d) => ({ ...(d.data() as Registration), id: d.id }))
    .filter((r) => r.status !== 'cancelled');

  const uidsToLookup = Array.from(new Set(regs.map((r) => r.userId).filter(Boolean))).slice(0, 90);
  const usersMap = new Map<string, UserProfile>();

  // Batch lookups (max 30 IDs per Firestore `in` query) instead of N+1 queries
  const chunks: string[][] = [];
  for (let i = 0; i < uidsToLookup.length; i += 30) {
    chunks.push(uidsToLookup.slice(i, i + 30));
  }

  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const uSnap = await getDocs(
          query(collection(db, 'users'), where(documentId(), 'in', chunk))
        );
        for (const docSnap of uSnap.docs) {
          usersMap.set(docSnap.id, { ...(docSnap.data() as UserProfile), uid: docSnap.id });
        }
      } catch {
        // Non-fatal; registration fields still provide IGN and FF UID
      }
    })
  );

  return regs.map((r) => {
    const u = usersMap.get(r.userId);
    return {
      userId: r.userId,
      playerName: u?.fullName || r.playerIgn || r.teamName || r.userId,
      freeFireIgn: r.playerIgn || u?.freeFireIgn || '',
      freeFireUid: r.playerFfUid || u?.freeFireUid || '',
      teamName: r.teamName || '',
    };
  });
}

function normalizeText(val: string): string {
  return val.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

function fallbackMatchPlayer(
  entry: { matchedUserId?: string; detectedIgn?: string; detectedFfUid?: string },
  joined: JoinedPlayerContext[]
): string {
  if (entry.matchedUserId && joined.some((j) => j.userId === entry.matchedUserId)) {
    return entry.matchedUserId;
  }
  const ffUid = (entry.detectedFfUid || '').replace(/\D/g, '');
  if (ffUid) {
    const byFfUid = joined.find((j) => j.freeFireUid.replace(/\D/g, '') === ffUid);
    if (byFfUid) return byFfUid.userId;
  }
  const ignNorm = normalizeText(entry.detectedIgn || '');
  if (ignNorm) {
    const exactIgn = joined.find(
      (j) =>
        normalizeText(j.freeFireIgn) === ignNorm ||
        normalizeText(j.playerName) === ignNorm ||
        normalizeText(j.teamName) === ignNorm
    );
    if (exactIgn) return exactIgn.userId;

    // Safe unique partial match for slightly stylized Free Fire IGNs
    if (ignNorm.length >= 4) {
      const partialMatches = joined.filter((j) => {
        const jIgn = normalizeText(j.freeFireIgn);
        return jIgn.length >= 4 && (jIgn.includes(ignNorm) || ignNorm.includes(jIgn));
      });
      if (partialMatches.length === 1) return partialMatches[0].userId;
    }
  }
  return '';
}

export async function analyzeResultScreenshot(params: {
  file: File;
  tournament?: Tournament | null;
  joinedPlayers: JoinedPlayerContext[];
  uploadToStorage?: boolean;
  onUploadProgress?: (pct: number) => void;
}): Promise<AnalyzeScreenshotResponse> {
  const { file, tournament, joinedPlayers, uploadToStorage = true, onUploadProgress } = params;
  const startedAt = performance.now();

  // Kick off Storage upload in the background so AI scanning never waits on it
  const screenshotUrlPromise = uploadToStorage
    ? uploadAsset('tournaments', file, onUploadProgress).catch(() => undefined)
    : undefined;

  const { base64, mimeType } = await compressImageForScan(file);

  const response = await fetch('/api/results/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      imageBase64: base64,
      mimeType,
      tournament: tournament
        ? {
            id: tournament.id,
            title: tournament.title,
            mode: tournament.mode,
            map: tournament.map,
          }
        : undefined,
      joinedPlayers,
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
    summary?: string;
    entries?: Array<{
      matchedUserId?: string;
      detectedIgn?: string;
      detectedFfUid?: string;
      position?: number;
      kills?: number;
      outcome?: string;
      confidence?: string;
    }>;
  };

  if (!response.ok) {
    throw new Error(payload.error || `Analysis failed with status ${response.status}`);
  }

  const rawEntries = Array.isArray(payload.entries) ? payload.entries : [];
  const entries: DetectedResultEntry[] = rawEntries.map((item) => {
    const pos = Math.max(1, Math.floor(Number(item.position) || 1));
    const kills = Math.max(0, Math.floor(Number(item.kills) || 0));
    const rawOutcome = (item.outcome || '').trim().toLowerCase() as ResultOutcome;
    const outcome: ResultOutcome = VALID_OUTCOMES.has(rawOutcome)
      ? rawOutcome
      : pos === 1
      ? 'winner'
      : pos <= 3
      ? 'runner_up'
      : 'eliminated';
    const conf =
      item.confidence === 'high' || item.confidence === 'medium' || item.confidence === 'low'
        ? item.confidence
        : 'medium';

    return {
      matchedUserId: fallbackMatchPlayer(item, joinedPlayers),
      detectedIgn: (item.detectedIgn || '').trim(),
      detectedFfUid: (item.detectedFfUid || '').trim(),
      position: pos,
      kills,
      outcome,
      confidence: conf,
    };
  });

  const durationMs = Math.max(1, Math.round(performance.now() - startedAt));

  return {
    summary: payload.summary || '',
    entries,
    durationMs,
    screenshotUrlPromise,
  };
}
