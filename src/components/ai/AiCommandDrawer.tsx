import React, { useEffect, useRef, useState } from 'react';
import {
  Sparkles,
  X,
  Send,
  Loader2,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
} from 'lucide-react';
import {
  buildLiveContextSnapshot,
  describeSensitiveAction,
  executeAdminAiTool,
  getToolDisplayLabel,
  SENSITIVE_AI_TOOLS,
  type AiToolContext,
} from '../../lib/adminAiTools';
import { useToast } from '../../contexts/ToastContext';
import type { AdminModuleId } from '../../types/firestore';

interface FunctionCallStep {
  type: 'function_call';
  id: string;
  name: string;
  arguments?: Record<string, unknown>;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'error';
  text: string;
  toolsRun?: { name: string; label: string; ok: boolean }[];
}

interface FunctionResultStep {
  type: 'function_result';
  call_id: string;
  name: string;
  result: string;
}

interface PendingApprovalState {
  calls: FunctionCallStep[];
  interactionId: string;
  toolLogSoFar: { name: string; label: string; ok: boolean }[];
}

const STARTER_PROMPTS = [
  'Dashboard summary batao',
  'Pending deposits dikhao',
  'Pending withdrawals dikhao',
  'Live aur open tournaments dikhao',
  'Aaj raat 9 baje Bermuda Squad tournament banao (entry 100, prize 3000, per kill 30, 48 slots)',
  'Sab players ko announcement bhejo',
];

const MAX_AUTO_TOOL_ROUNDS = 5;
const SNAPSHOT_TTL_MS = 20_000;

const READ_ONLY_TOOLS = new Set([
  'get_dashboard_summary',
  'list_tournaments',
  'get_tournament_roster',
  'search_players',
  'list_pending_deposits',
  'list_pending_withdrawals',
  'list_open_tickets',
  'navigate_to_module',
]);

export function AiCommandDrawer({
  open,
  onClose,
  activeModule,
  onNavigate,
  onSelectRoomTournament,
}: {
  open: boolean;
  onClose: () => void;
  activeModule: AdminModuleId;
  onNavigate: (module: AdminModuleId) => void;
  onSelectRoomTournament: (tournamentId: string) => void;
}) {
  const { showToast } = useToast();

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Assalam-o-Alaikum! Main JA Command AI hoon. Aap mujhe English ya Roman Urdu mein koi bhi admin kaam keh sakte hain — tournaments banana, room ID release karna, V/Pro Badge dena, deposits/withdrawals check ya approve karna, notifications bhejna, ya results save/publish karna.',
    },
  ]);
  // Server-managed Interactions API chain ID so function_call/function_result ordering is always valid
  const [lastInteractionId, setLastInteractionId] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('Thinking...');
  const [pendingApproval, setPendingApproval] = useState<PendingApprovalState | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const snapshotRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const snapshotPromiseRef = useRef<Promise<string> | null>(null);

  const toolCtx: AiToolContext = {
    onNavigate,
    onSelectRoomTournament,
  };

  const refreshSnapshot = (force = false): Promise<string> => {
    const fresh = !force && snapshotRef.current.text && Date.now() - snapshotRef.current.at < SNAPSHOT_TTL_MS;
    if (fresh) return Promise.resolve(snapshotRef.current.text);
    if (snapshotPromiseRef.current && !force) return snapshotPromiseRef.current;

    const p = buildLiveContextSnapshot()
      .then((text) => {
        snapshotRef.current = { text, at: Date.now() };
        return text;
      })
      .finally(() => {
        snapshotPromiseRef.current = null;
      });
    snapshotPromiseRef.current = p;
    return p;
  };

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 80);
      // Pre-warm live snapshot in the background as soon as the drawer opens
      void refreshSnapshot(true);
    }
  }, [open]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, busy, pendingApproval]);

  const callAiEndpoint = async (
    payloadInput: string | FunctionResultStep[],
    previousInteractionId: string | null,
    contextSnapshot: string
  ) => {
    const res = await fetch('/api/ai/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: payloadInput,
        ...(previousInteractionId ? { previousInteractionId } : {}),
        activeModule,
        todayDate: new Date().toISOString().slice(0, 10),
        contextSnapshot,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      id?: string;
      error?: string;
      outputText?: string;
      steps?: unknown[];
      functionCalls?: FunctionCallStep[];
    };
    if (!res.ok) {
      throw new Error(data.error || `AI request failed (${res.status})`);
    }
    return data;
  };

  const runToolLoop = async (
    initialInput: string | FunctionResultStep[],
    startingInteractionId: string | null,
    initialToolLog: { name: string; label: string; ok: boolean }[] = []
  ) => {
    let currentInput: string | FunctionResultStep[] = initialInput;
    let currentPrevId: string | null = startingInteractionId;
    const toolLog = [...initialToolLog];
    let snapshotText = await refreshSnapshot(false);

    for (let round = 0; round < MAX_AUTO_TOOL_ROUNDS; round++) {
      const reply = await callAiEndpoint(currentInput, currentPrevId, snapshotText);
      const calls = Array.isArray(reply.functionCalls) ? reply.functionCalls : [];
      const replyId = typeof reply.id === 'string' && reply.id ? reply.id : null;

      if (calls.length === 0) {
        if (replyId) setLastInteractionId(replyId);
        setMessages((prev) => [
          ...prev,
          {
            id: `a_${Date.now()}`,
            role: 'assistant',
            text: reply.outputText?.trim() || 'Kaam mukammal ho gaya.',
            toolsRun: toolLog.length > 0 ? toolLog : undefined,
          },
        ]);
        return;
      }

      if (!replyId) {
        throw new Error('AI response is missing interaction ID for tool continuation.');
      }

      const hasSensitive = calls.some((c) => SENSITIVE_AI_TOOLS.has(c.name));
      if (hasSensitive) {
        setPendingApproval({
          calls,
          interactionId: replyId,
          toolLogSoFar: toolLog,
        });
        return;
      }

      setBusyLabel(`${getToolDisplayLabel(calls[0].name)}...`);
      let mutated = false;
      const resultSteps: FunctionResultStep[] = await Promise.all(
        calls.map(async (call) => {
          if (!READ_ONLY_TOOLS.has(call.name)) mutated = true;
          const out = await executeAdminAiTool(call.name, call.arguments || {}, toolCtx);
          toolLog.push({
            name: call.name,
            label: getToolDisplayLabel(call.name),
            ok: !out.error,
          });
          return {
            type: 'function_result' as const,
            call_id: call.id,
            name: call.name,
            result: JSON.stringify(out),
          };
        })
      );

      if (mutated) {
        // Invalidate snapshot cache after any write action
        snapshotRef.current.at = 0;
        snapshotText = '';
      }
      setBusyLabel('Replying...');
      currentInput = resultSteps;
      currentPrevId = replyId;
    }

    // Do not point lastInteractionId at an unresolved function_call turn
    setLastInteractionId(null);
    setMessages((prev) => [
      ...prev,
      {
        id: `a_max_${Date.now()}`,
        role: 'assistant',
        text: 'Multiple steps completed. Please send a follow-up if you need anything else.',
        toolsRun: toolLog.length > 0 ? toolLog : undefined,
      },
    ]);
  };

  const handleSend = async (promptOverride?: string) => {
    const text = (promptOverride ?? input).trim();
    if (!text || busy || pendingApproval) return;

    setInput('');
    setMessages((prev) => [
      ...prev,
      { id: `u_${Date.now()}`, role: 'user', text },
    ]);
    setBusyLabel('Processing...');
    setBusy(true);

    try {
      await runToolLoop(text, lastInteractionId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Something went wrong.';
      // If a chained interaction expired or became invalid, reset so the next prompt starts clean
      if (msg.includes('400') || msg.includes('404') || msg.toLowerCase().includes('interaction')) {
        setLastInteractionId(null);
      }
      setMessages((prev) => [
        ...prev,
        { id: `e_${Date.now()}`, role: 'error', text: msg },
      ]);
      showToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleResolveApproval = async (approved: boolean) => {
    if (!pendingApproval || busy) return;
    const { calls, interactionId, toolLogSoFar } = pendingApproval;
    setPendingApproval(null);
    setBusyLabel(approved ? 'Executing confirmed action...' : 'Cancelling...');
    setBusy(true);

    const toolLog = [...toolLogSoFar];
    try {
      const resultSteps: FunctionResultStep[] = await Promise.all(
        calls.map(async (call) => {
          if (!approved && !READ_ONLY_TOOLS.has(call.name)) {
            toolLog.push({
              name: call.name,
              label: `Cancelled: ${getToolDisplayLabel(call.name)}`,
              ok: false,
            });
            return {
              type: 'function_result' as const,
              call_id: call.id,
              name: call.name,
              result: JSON.stringify({
                cancelled: true,
                message: 'Admin cancelled this action before execution.',
              }),
            };
          }
          const out = await executeAdminAiTool(call.name, call.arguments || {}, toolCtx);
          toolLog.push({
            name: call.name,
            label: getToolDisplayLabel(call.name),
            ok: !out.error,
          });
          return {
            type: 'function_result' as const,
            call_id: call.id,
            name: call.name,
            result: JSON.stringify(out),
          };
        })
      );

      if (approved) {
        snapshotRef.current.at = 0;
      }
      setBusyLabel('Replying...');
      await runToolLoop(resultSteps, interactionId, toolLog);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Action execution failed.';
      setLastInteractionId(null);
      setMessages((prev) => [
        ...prev,
        { id: `e_${Date.now()}`, role: 'error', text: msg },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const handleClear = () => {
    if (busy) return;
    setLastInteractionId(null);
    setPendingApproval(null);
    setMessages([
      {
        id: `welcome_${Date.now()}`,
        role: 'assistant',
        text: 'Chat clear ho gayi. Koi naya kaam batayein!',
      },
    ]);
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="w-full sm:max-w-md h-[100dvh] bg-[#111118] sm:border-l border-white/10 flex flex-col shadow-2xl">
        {/* Header */}
        <div className="h-14 sm:h-16 px-4 sm:px-5 border-b border-white/10 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#7C3AED]/20 border border-[#7C3AED]/40 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-[#A78BFA]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white truncate">JA Command AI</h2>
              <p className="text-[11px] text-zinc-400 truncate">
                Roman Urdu / English admin copilot
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleClear}
              disabled={busy}
              title="Clear chat"
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/5 transition-colors disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close AI Assistant"
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/5 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col ${
                m.role === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              <div
                className={`max-w-[88%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                  m.role === 'user'
                    ? 'bg-[#7C3AED] text-white'
                    : m.role === 'error'
                    ? 'bg-rose-500/10 border border-rose-500/30 text-rose-300'
                    : 'bg-[#09090D] border border-white/10 text-zinc-200'
                }`}
              >
                {m.role === 'error' && (
                  <span className="inline-flex items-center gap-1 font-semibold mr-1.5 text-rose-400">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Error:
                  </span>
                )}
                {m.text}
              </div>

              {m.toolsRun && m.toolsRun.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 px-1">
                  {m.toolsRun.map((t, idx) => (
                    <span
                      key={`${m.id}_tool_${idx}`}
                      className={`inline-flex items-center gap-1 text-[10px] ${
                        t.ok ? 'text-emerald-400' : 'text-amber-300'
                      }`}
                    >
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      {t.label}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}

          {/* Sensitive Action Confirmation Card */}
          {pendingApproval && (
            <div className="bg-[#09090D] border border-[#EAB308]/50 rounded-xl p-3.5 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#FDE047]">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                Confirm Admin Action
              </div>
              <ul className="space-y-1.5 text-xs text-zinc-200">
                {pendingApproval.calls.map((c) => (
                  <li key={c.id} className="leading-snug">
                    • {describeSensitiveAction(c.name, c.arguments || {})}
                  </li>
                ))}
              </ul>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleResolveApproval(true)}
                  className="flex-1 py-1.5 px-3 rounded-lg bg-[#EAB308] hover:bg-[#CA8A04] text-[#09090D] text-xs font-semibold transition-colors"
                >
                  Confirm &amp; Execute
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleResolveApproval(false)}
                  className="py-1.5 px-3 rounded-lg border border-white/15 text-zinc-300 hover:text-white hover:bg-white/5 text-xs font-medium transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {busy && (
            <div className="flex items-center gap-2 text-xs text-zinc-400 px-1">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#A78BFA]" />
              {busyLabel}
            </div>
          )}

          {/* Starter suggestions only when conversation is fresh */}
          {messages.length <= 1 && !busy && (
            <div className="pt-2 space-y-2">
              <p className="text-[11px] font-medium text-zinc-500">Quick commands</p>
              <div className="flex flex-wrap gap-1.5">
                {STARTER_PROMPTS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => void handleSend(p)}
                    className="text-left text-[11px] px-2.5 py-1.5 rounded-lg bg-[#09090D] border border-white/10 hover:border-[#7C3AED]/60 text-zinc-300 hover:text-white transition-colors"
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div ref={endRef} />
        </div>

        {/* Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSend();
          }}
          className="px-3.5 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] border-t border-white/10 bg-[#09090D]/60 shrink-0"
        >
          <div className="flex items-center gap-2">
            <input
              ref={inputRef}
              type="text"
              value={input}
              disabled={busy || Boolean(pendingApproval)}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                pendingApproval
                  ? 'Confirm or cancel the action above...'
                  : 'Koi kaam batayein (e.g. pending deposits dikhao)...'
              }
              className="flex-1 h-11 sm:h-10 rounded-lg bg-[#111118] border border-white/10 px-3.5 text-base sm:text-xs text-white placeholder-zinc-500 focus:border-[#7C3AED] focus:outline-none disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={busy || !input.trim() || Boolean(pendingApproval)}
              aria-label="Send command"
              className="h-11 w-11 sm:h-10 sm:w-10 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-40 text-white flex items-center justify-center shrink-0 transition-colors"
            >
              {busy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
