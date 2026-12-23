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
      required: [
        'title',
        'mode',
        'map',
        'matchDate',
        'matchTime',
        'entryFee',
        'prizePool',
        'perKillReward',
        'totalSlots',
      ],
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
          description:
            'draft, upcoming, registration_open, registration_closed, live, completed, or cancelled.',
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
      required: [
        'tournamentId',
        'userId',
        'playerName',
        'position',
        'kills',
        'killReward',
        'placementReward',
        'outcome',
      ],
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
    const body = (await readJsonBody(req)) as {
      input?: unknown;
      previousInteractionId?: string;
      activeModule?: string;
      todayDate?: string;
      contextSnapshot?: string;
    };

    const hasValidStringInput = typeof body.input === 'string' && body.input.trim().length > 0;
    const hasValidArrayInput = Array.isArray(body.input) && body.input.length > 0;
    if (!hasValidStringInput && !hasValidArrayInput) {
      sendJson(res, 400, { error: 'Chat input is required.' });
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

    sendJson(res, 200, {
      id: interaction.id,
      outputText,
      steps,
      functionCalls,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'AI command request failed.';
    const status = message.includes('GEMINI_API_KEY') ? 500 : 502;
    console.error('AI command error:', err);
    sendJson(res, status, { error: message });
  }
}
