import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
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
      'GEMINI_API_KEY is not configured. Add it in Settings > Secrets to enable AI features.'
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

async function createServerApp() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.post('/api/results/analyze', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as AnalyzeRequestBody;
      const rawBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
      const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';

      if (!rawBase64) {
        res.status(400).json({ error: 'Screenshot image data is required.' });
        return;
      }

      const normalizedMime = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;
      if (!ALLOWED_MIME_TYPES.has(normalizedMime)) {
        res.status(400).json({ error: 'Unsupported image format. Upload PNG, JPG, or WEBP.' });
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
        res.status(502).json({ error: 'AI returned an empty response for this screenshot.' });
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

      res.json({
        summary: parsed.summary || '',
        entries: Array.isArray(parsed.entries) ? parsed.entries : [],
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to analyze result screenshot.';
      const status = message.includes('GEMINI_API_KEY') ? 500 : 502;
      console.error('Result screenshot analysis error:', err);
      res.status(status).json({ error: message });
    }
  });

  const ADMIN_AI_TOOLS = [
    {
      type: 'function' as const,
      name: 'get_dashboard_summary',
      description:
        'Get live counts from Firestore: total players, tournaments by status, pending deposits, pending withdrawals, and open support tickets.',
      parameters: { type: 'object', properties: {} },
    },
    {
      type: 'function' as const,
      name: 'list_tournaments',
      description: 'List tournaments from Firestore, optionally filtered by status or search query.',
      parameters: {
        type: 'object',
        properties: {
          status: {
            type: 'string',
            description:
              'Optional filter: draft, upcoming, registration_open, registration_closed, live, completed, cancelled, or all.',
          },
          search: { type: 'string', description: 'Optional title/map/mode keyword filter.' },
          limitCount: { type: 'integer', description: 'Max tournaments to return (default 20).' },
        },
      },
    },
    {
      type: 'function' as const,
      name: 'get_tournament_roster',
      description: 'List all joined/registered players and their current match results for a tournament.',
      parameters: {
        type: 'object',
        properties: {
          tournamentId: { type: 'string', description: 'The exact tournament document ID.' },
        },
        required: ['tournamentId'],
      },
    },
    {
      type: 'function' as const,
      name: 'search_players',
      description: 'Search registered players by name, Free Fire IGN, Free Fire UID, email, or Firebase UID.',
      parameters: {
        type: 'object',
        properties: {
          queryText: {
            type: 'string',
            description: 'Search text (leave empty to list recent players).',
          },
          status: {
            type: 'string',
            description: 'Optional status filter: active, suspended, banned, or all.',
          },
        },
      },
    },
    {
      type: 'function' as const,
      name: 'list_pending_deposits',
      description: 'List pending player deposit requests awaiting admin review.',
      parameters: { type: 'object', properties: {} },
    },
    {
      type: 'function' as const,
      name: 'list_pending_withdrawals',
      description: 'List pending player withdrawal requests awaiting admin payout approval or rejection.',
      parameters: { type: 'object', properties: {} },
    },
    {
      type: 'function' as const,
      name: 'list_open_tickets',
      description: 'List open or in-progress player support tickets.',
      parameters: { type: 'object', properties: {} },
    },
    {
      type: 'function' as const,
      name: 'navigate_to_module',
      description: 'Switch the Admin Panel screen to a specific module.',
      parameters: {
        type: 'object',
        properties: {
          moduleId: {
            type: 'string',
            description:
              'One of: overview, tournaments, rooms, deposits, withdrawals, results, players, payments, content, notifications, support, settings.',
          },
          tournamentId: {
            type: 'string',
            description: 'Optional tournamentId to pre-select when navigating to rooms.',
          },
        },
        required: ['moduleId'],
      },
    },
    {
      type: 'function' as const,
      name: 'create_tournament',
      description: 'Create and save a new tournament in Firestore tournaments/{id}.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Tournament title (3-120 chars).' },
          mode: { type: 'string', description: '1v1, Solo, Duo, or Squad (use 1v1 for Lone Wolf).' },
          map: { type: 'string', description: 'Bermuda, Purgatory, Kalahari, Alpine, NeXTerra, or Lone Wolf.' },
          tournamentType: {
            type: 'string',
            description: 'Optional: standard, survivor, or kill_rush.',
          },
          matchDate: { type: 'string', description: 'YYYY-MM-DD date.' },
          matchTime: { type: 'string', description: 'HH:mm 24-hour time.' },
          entryFee: { type: 'number', description: 'Entry fee in PKR (0 for free).' },
          prizePool: { type: 'number', description: 'Total prize pool in PKR.' },
          perKillReward: { type: 'number', description: 'Reward per kill in PKR.' },
          totalSlots: { type: 'integer', description: 'Total slots between 2 and 200.' },
          status: {
            type: 'string',
            description:
              'Optional initial status: draft, upcoming, or registration_open (default registration_open).',
          },
          rules: { type: 'string', description: 'Optional match rules.' },
          positionRewards: {
            type: 'array',
            description: 'Optional placement prizes list.',
            items: {
              type: 'object',
              properties: {
                position: { type: 'integer' },
                reward: { type: 'number' },
              },
              required: ['position', 'reward'],
            },
          },
        },
        required: ['title', 'mode', 'map', 'matchDate', 'matchTime', 'entryFee', 'prizePool', 'perKillReward', 'totalSlots'],
      },
    },
    {
      type: 'function' as const,
      name: 'update_tournament_status',
      description: 'Change the status of an existing tournament.',
      parameters: {
        type: 'object',
        properties: {
          tournamentId: { type: 'string' },
          status: {
            type: 'string',
            description: 'draft, upcoming, registration_open, registration_closed, live, completed, or cancelled.',
          },
        },
        required: ['tournamentId', 'status'],
      },
    },
    {
      type: 'function' as const,
      name: 'set_room_credentials',
      description:
        'Set or update Free Fire custom room ID and password at tournaments/{id}/roomCredentials/details, optionally releasing immediately and notifying registered players.',
      parameters: {
        type: 'object',
        properties: {
          tournamentId: { type: 'string' },
          roomId: { type: 'string' },
          roomPassword: { type: 'string' },
          note: { type: 'string', description: 'Optional note shown to joined players.' },
          releaseNow: {
            type: 'boolean',
            description: 'If true, releases credentials immediately and notifies confirmed players.',
          },
        },
        required: ['tournamentId', 'roomId', 'roomPassword'],
      },
    },
    {
      type: 'function' as const,
      name: 'manage_player_badge',
      description:
        'Add or remove a badge on a player profile (e.g. "V Badge", "Pro Badge", "Champion", "MVP", "Top Fragger", "Survivor", "Verified Pro", or any custom label).',
      parameters: {
        type: 'object',
        properties: {
          userId: { type: 'string', description: 'Player Firebase UID.' },
          badge: { type: 'string', description: 'Badge label such as "V Badge", "Pro Badge", "Champion".' },
          action: { type: 'string', description: '"add" or "remove".' },
          notifyPlayer: { type: 'boolean', description: 'Send notification when adding (default true).' },
        },
        required: ['userId', 'badge', 'action'],
      },
    },
    {
      type: 'function' as const,
      name: 'create_announcement',
      description: 'Publish a new announcement shown in the Player App.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          body: { type: 'string' },
          priority: { type: 'string', description: 'normal, high, or urgent.' },
          pinned: { type: 'boolean' },
        },
        required: ['title', 'body'],
      },
    },
    {
      type: 'function' as const,
      name: 'send_notification',
      description: 'Send an in-app notification to all players (userId: "all") or a specific player UID.',
      parameters: {
        type: 'object',
        properties: {
          userId: { type: 'string', description: '"all" for broadcast or specific player UID.' },
          title: { type: 'string' },
          message: { type: 'string' },
          type: {
            type: 'string',
            description: 'general, tournament, wallet, room, or result.',
          },
          tournamentId: { type: 'string', description: 'Optional related tournamentId.' },
        },
        required: ['userId', 'title', 'message'],
      },
    },
    {
      type: 'function' as const,
      name: 'set_match_result_draft',
      description:
        'Save a match result draft (position, kills, kill reward, placement reward) for a player in a tournament. Does NOT credit wallet until published.',
      parameters: {
        type: 'object',
        properties: {
          tournamentId: { type: 'string' },
          userId: { type: 'string' },
          playerName: { type: 'string' },
          freeFireIgn: { type: 'string' },
          position: { type: 'integer' },
          kills: { type: 'integer' },
          killReward: { type: 'number' },
          placementReward: { type: 'number' },
          outcome: {
            type: 'string',
            description: 'winner, runner_up, eliminated, disqualified, or pending.',
          },
        },
        required: ['tournamentId', 'userId', 'playerName', 'position', 'kills', 'killReward', 'placementReward', 'outcome'],
      },
    },
    {
      type: 'function' as const,
      name: 'reply_support_ticket',
      description: 'Send an admin reply to a support ticket and optionally mark it resolved/closed/in_progress.',
      parameters: {
        type: 'object',
        properties: {
          ticketId: { type: 'string' },
          reply: { type: 'string' },
          status: { type: 'string', description: 'in_progress, resolved, or closed.' },
        },
        required: ['ticketId', 'reply', 'status'],
      },
    },
    // Sensitive / financial actions: executed ONLY after admin clicks Confirm in the AI drawer
    {
      type: 'function' as const,
      name: 'approve_or_reject_deposit',
      description:
        'Approve (credits wallet & records transaction) or reject a pending deposit request. Always requires admin confirmation in UI.',
      parameters: {
        type: 'object',
        properties: {
          requestId: { type: 'string' },
          decision: { type: 'string', description: 'approve or reject.' },
          note: { type: 'string', description: 'Optional admin note or rejection reason.' },
        },
        required: ['requestId', 'decision'],
      },
    },
    {
      type: 'function' as const,
      name: 'approve_or_reject_withdrawal',
      description:
        'Approve (funds already deducted on request — no double deduction) or reject (refunds wallet) a pending withdrawal request. Always requires admin confirmation in UI.',
      parameters: {
        type: 'object',
        properties: {
          requestId: { type: 'string' },
          decision: { type: 'string', description: 'approve or reject.' },
          note: { type: 'string', description: 'Optional payout ref or rejection reason.' },
        },
        required: ['requestId', 'decision'],
      },
    },
    {
      type: 'function' as const,
      name: 'update_player_account_status',
      description:
        'Set a player accountStatus to active, suspended, or banned. Always requires admin confirmation in UI.',
      parameters: {
        type: 'object',
        properties: {
          userId: { type: 'string' },
          status: { type: 'string', description: 'active, suspended, or banned.' },
          reason: { type: 'string' },
        },
        required: ['userId', 'status'],
      },
    },
    {
      type: 'function' as const,
      name: 'publish_match_result',
      description:
        'Atomically publish a saved match result, credit winner wallet, update leaderboards, and notify the player. Always requires admin confirmation in UI.',
      parameters: {
        type: 'object',
        properties: {
          resultId: { type: 'string', description: 'Composite result doc ID (tournamentId_userId).' },
        },
        required: ['resultId'],
      },
    },
  ];

  app.post('/api/ai/command', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        input?: unknown;
        previousInteractionId?: string;
        activeModule?: string;
        todayDate?: string;
        contextSnapshot?: string;
      };

      const hasValidStringInput = typeof body.input === 'string' && body.input.trim().length > 0;
      const hasValidArrayInput = Array.isArray(body.input) && body.input.length > 0;
      if (!hasValidStringInput && !hasValidArrayInput) {
        res.status(400).json({ error: 'Chat input is required.' });
        return;
      }

      const today = body.todayDate || new Date().toISOString().slice(0, 10);
      const activeModule = body.activeModule || 'overview';
      const snapshotBlock =
        typeof body.contextSnapshot === 'string' && body.contextSnapshot.trim()
          ? `Live Firestore Snapshot (use directly to answer instant questions without calling read tools unless you need fresh details):\n${body.contextSnapshot.trim()}`
          : '';

      const systemInstruction = [
        'You are JA Command AI, the ultra-fast operations copilot inside the JA BATTLE Admin Panel.',
        'Language: Reply super concisely in the exact language the admin uses (Roman Urdu, Urdu, or English).',
        `Today: ${today} | Active Module: "${activeModule}" | Currency: PKR.`,
        snapshotBlock,
        'Rules:',
        '- Answer summary/status/list questions straight from the Live Snapshot when the data is already there (faster, 1 step!). Only call read tools when you need deeper details (like a tournament roster, player search, or fresh write verification).',
        '- Never invent IDs, UIDs, or numbers.',
        '- Withdrawals: player balance is pre-deducted when requested; approve never double-deducts, reject refunds.',
        '- Sensitive actions (deposit/withdrawal approve/reject, ban/suspend, publish result) are automatically gated by a Confirm/Cancel card in the UI.',
        '- Keep replies short, punchy, and scannable.',
      ]
        .filter(Boolean)
        .join('\n');

      const previousInteractionId =
        typeof body.previousInteractionId === 'string' && body.previousInteractionId.trim()
          ? body.previousInteractionId.trim()
          : undefined;

      const ai = getAiClient();
      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction: systemInstruction,
        input: body.input as Parameters<typeof ai.interactions.create>[0]['input'],
        ...(previousInteractionId ? { previous_interaction_id: previousInteractionId } : {}),
        tools: ADMIN_AI_TOOLS,
        generation_config: {
          thinking_level: 'minimal',
        },
      });

      const steps = Array.isArray(interaction.steps) ? interaction.steps : [];
      const functionCalls = steps.filter(
        (step): step is Extract<(typeof steps)[number], { type: 'function_call' }> =>
          step.type === 'function_call'
      );

      let outputText = interaction.output_text ?? '';
      if (!outputText.trim()) {
        const parts: string[] = [];
        for (const step of steps) {
          if (step.type === 'model_output' && Array.isArray(step.content)) {
            for (const c of step.content) {
              if (c.type === 'text' && typeof c.text === 'string' && c.text) {
                parts.push(c.text);
              }
            }
          }
        }
        outputText = parts.join('');
      }

      res.json({
        id: interaction.id,
        outputText,
        steps,
        functionCalls,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'AI command request failed.';
      const status = message.includes('GEMINI_API_KEY') ? 500 : 502;
      console.error('AI command error:', err);
      res.status(status).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`JA BATTLE Admin server listening on port ${PORT}`);
  });
}

void createServerApp();
