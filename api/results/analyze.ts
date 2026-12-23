import type { IncomingMessage, ServerResponse } from 'node:http';
import { GoogleGenAI } from '@google/genai';

type VercelRequest = IncomingMessage & {
  body?: unknown;
  method?: string;
};

type VercelResponse = ServerResponse & {
  status?: (code: number) => VercelResponse;
  json?: (body: unknown) => unknown;
};

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

interface JoinedPlayerInput {
  userId: string;
  playerName?: string;
  freeFireIgn?: string;
  freeFireUid?: string;
  teamName?: string;
}

interface AnalyzeRequestBody {
  imageBase64?: string;
  mimeType?: string;
  tournament?: {
    id?: string;
    title?: string;
    mode?: string;
    map?: string;
  };
  joinedPlayers?: JoinedPlayerInput[];
}

let cachedAiClient: GoogleGenAI | null = null;
let cachedApiKey = '';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add it in Vercel Project Settings > Environment Variables and redeploy.'
    );
  }
  if (!cachedAiClient || cachedApiKey !== apiKey) {
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedApiKey = apiKey;
  }
  return cachedAiClient;
}

function sendJson(res: VercelResponse, statusCode: number, data: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}

async function readJsonBody(req: VercelRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    return req.body.trim() ? (JSON.parse(req.body) as Record<string, unknown>) : {};
  }
  if (Buffer.isBuffer(req.body)) {
    const text = req.body.toString('utf8').trim();
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed. Use POST.' });
    return;
  }

  try {
    const body = (await readJsonBody(req)) as AnalyzeRequestBody;
    const rawBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';

    if (!rawBase64) {
      sendJson(res, 400, { error: 'Screenshot image data is required.' });
      return;
    }

    const normalizedMime = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;
    if (!ALLOWED_MIME_TYPES.has(normalizedMime)) {
      sendJson(res, 400, { error: 'Unsupported image format. Upload PNG, JPG, or WEBP.' });
      return;
    }

    const joinedPlayers = Array.isArray(body.joinedPlayers) ? body.joinedPlayers.slice(0, 200) : [];
    const rosterLines = joinedPlayers.map((p) => {
      const parts = [
        p.userId,
        p.freeFireIgn || '',
        p.freeFireUid || '',
        p.playerName && p.playerName !== p.freeFireIgn ? p.playerName : '',
        p.teamName || '',
      ];
      return parts.join('|');
    });

    const tournamentContext = body.tournament?.title
      ? `${body.tournament.title} (${body.tournament.mode || ''}/${body.tournament.map || ''})`
      : 'Free Fire match result';

    const promptText = [
      `Match: ${tournamentContext}`,
      'Extract all visible player rows: position (1=BOOYAH), kills, IGN, Free Fire UID, outcome (winner for #1, runner_up for #2-#3, eliminated for #4+), confidence (high/medium/low).',
      joinedPlayers.length > 0
        ? `Roster (userId|IGN|ffUid|name|team):\n${rosterLines.join('\n')}\nSet matchedUserId to the exact userId from Roster if matched, else "".`
        : 'No roster provided; set matchedUserId="".',
    ].join('\n');

    const ai = getAiClient();
    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      system_instruction:
        'Fast, accurate Free Fire scoreboard OCR. Read ranks, kills, IGNs, and numeric UIDs strictly from the image. Never invent players.',
      input: [
        {
          type: 'image',
          mime_type: normalizedMime,
          data: rawBase64,
        },
        {
          type: 'text',
          text: promptText,
        },
      ],
      generation_config: {
        thinking_level: 'minimal',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            summary: { type: 'string' },
            entries: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  matchedUserId: { type: 'string' },
                  detectedIgn: { type: 'string' },
                  detectedFfUid: { type: 'string' },
                  position: { type: 'integer' },
                  kills: { type: 'integer' },
                  outcome: { type: 'string' },
                  confidence: { type: 'string' },
                },
                required: [
                  'matchedUserId',
                  'detectedIgn',
                  'detectedFfUid',
                  'position',
                  'kills',
                  'outcome',
                  'confidence',
                ],
              },
            },
          },
          required: ['summary', 'entries'],
        },
      },
      store: false,
    });

    let rawText = interaction.output_text?.trim() || '';
    if (!rawText && Array.isArray(interaction.steps)) {
      const parts: string[] = [];
      for (const step of interaction.steps) {
        if (step.type === 'model_output' && Array.isArray(step.content)) {
          for (const c of step.content) {
            if (c.type === 'text' && typeof c.text === 'string' && c.text) {
              parts.push(c.text);
            }
          }
        }
      }
      rawText = parts.join('').trim();
    }
    if (!rawText) {
      sendJson(res, 502, { error: 'AI returned an empty response for this screenshot.' });
      return;
    }

    const jsonMatch =
      rawText.match(/```json\s*([\s\S]*?)\s*```/) || rawText.match(/(\{[\s\S]*\})/);
    const parsed = JSON.parse(jsonMatch ? jsonMatch[1] : rawText) as {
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

    sendJson(res, 200, {
      summary: parsed.summary || '',
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to analyze result screenshot.';
    const status = message.includes('GEMINI_API_KEY') ? 500 : 502;
    console.error('Result screenshot analysis error:', err);
    sendJson(res, status, { error: message });
  }
}
