import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  query,
  orderBy,
  limit,
  getDoc,
  setDoc,
  deleteDoc,
  onSnapshot,
  serverTimestamp,
} from 'firebase/firestore';
import { Save, Plus, Trash2, Loader2, ShieldPlus } from 'lucide-react';
import {
  db,
  stripUndefined,
  writeAuditLog,
  formatTimestamp,
  parseFirestoreErrorMessage,
  BOOTSTRAP_ADMIN_EMAIL,
} from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  PageHeader,
  FilterTabs,
  SearchInput,
  TableSkeleton,
  INPUT_CLASS,
  LABEL_CLASS,
  BTN_PRIMARY,
  BTN_SECONDARY,
} from '../ui/Primitives';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import type { AppSettings, AuditLog, AdminUserRecord, FaqItem } from '../../types/firestore';

export function SettingsAuditModule() {
  const { authReady, isAdmin, isBootstrapAdmin } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<'settings' | 'audit' | 'admins'>('settings');

  // App Settings
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settings, setSettings] = useState<AppSettings>({
    appName: 'JA BATTLE',
    currencySymbol: 'PKR',
    whatsappSupportUrl: '',
    supportEmail: BOOTSTRAP_ADMIN_EMAIL,
    rulesText: '',
    faqItems: [],
    minDeposit: 100,
    minWithdrawal: 200,
    cancellationWindowMinutes: 30,
    allowResultScreenshots: true,
  });

  // Audit logs
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [logSearch, setLogSearch] = useState('');

  // Admin Users
  const [admins, setAdmins] = useState<AdminUserRecord[]>([]);
  const [newAdminUid, setNewAdminUid] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminName, setNewAdminName] = useState('');
  const [addingAdmin, setAddingAdmin] = useState(false);
  const [removeAdminTarget, setRemoveAdminTarget] = useState<AdminUserRecord | null>(null);

  useEffect(() => {
    if (!authReady || !isAdmin) return;

    getDoc(doc(db, 'appSettings', 'global'))
      .then((snap) => {
        if (snap.exists()) {
          const data = snap.data() as AppSettings;
          setSettings({
            appName: data.appName || 'JA BATTLE',
            currencySymbol: data.currencySymbol || 'PKR',
            whatsappSupportUrl: data.whatsappSupportUrl || '',
            supportEmail: data.supportEmail || '',
            rulesText: data.rulesText || '',
            faqItems: Array.isArray(data.faqItems) ? data.faqItems : [],
            minDeposit: Number(data.minDeposit) || 0,
            minWithdrawal: Number(data.minWithdrawal) || 0,
            cancellationWindowMinutes: data.cancellationWindowMinutes ?? 30,
            allowResultScreenshots: Boolean(data.allowResultScreenshots),
          });
        }
      })
      .finally(() => setSettingsLoading(false));

    const unsubLogs = onSnapshot(
      query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(150)),
      (snap) => {
        setLogs(snap.docs.map((d) => ({ ...(d.data() as AuditLog), id: d.id })));
      }
    );

    const unsubAdmins = onSnapshot(
      query(collection(db, 'adminUsers'), limit(50)),
      (snap) => {
        setAdmins(snap.docs.map((d) => ({ ...(d.data() as AdminUserRecord), uid: d.id })));
      }
    );

    return () => {
      unsubLogs();
      unsubAdmins();
    };
  }, [authReady, isAdmin]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const cleanFaqs: FaqItem[] = (settings.faqItems || [])
        .filter((f) => f.question.trim() && f.answer.trim())
        .slice(0, 30)
        .map((f) => ({ question: f.question.trim(), answer: f.answer.trim() }));

      const payload = stripUndefined({
        appName: settings.appName.trim() || 'JA BATTLE',
        currencySymbol: settings.currencySymbol.trim() || 'PKR',
        whatsappSupportUrl: settings.whatsappSupportUrl?.trim() || undefined,
        supportEmail: settings.supportEmail?.trim() || undefined,
        rulesText: settings.rulesText?.trim() || undefined,
        faqItems: cleanFaqs,
        minDeposit: Math.max(0, Number(settings.minDeposit) || 0),
        minWithdrawal: Math.max(0, Number(settings.minWithdrawal) || 0),
        cancellationWindowMinutes: Math.max(
          0,
          Math.floor(Number(settings.cancellationWindowMinutes) || 0)
        ),
        allowResultScreenshots: Boolean(settings.allowResultScreenshots),
        updatedAt: serverTimestamp(),
      });

      await setDoc(doc(db, 'appSettings', 'global'), payload);
      await writeAuditLog('Updated global app settings', 'appSettings/global');
      showToast('App settings saved.', 'success');
    } catch (err) {
      showToast(`Save failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const addFaq = () => {
    if ((settings.faqItems || []).length >= 30) {
      showToast('Maximum 30 FAQ items allowed.', 'error');
      return;
    }
    setSettings((p) => ({
      ...p,
      faqItems: [...(p.faqItems || []), { question: '', answer: '' }],
    }));
  };

  const updateFaq = (index: number, field: keyof FaqItem, value: string) => {
    setSettings((p) => ({
      ...p,
      faqItems: (p.faqItems || []).map((item, i) =>
        i === index ? { ...item, [field]: value } : item
      ),
    }));
  };

  const removeFaq = (index: number) => {
    setSettings((p) => ({
      ...p,
      faqItems: (p.faqItems || []).filter((_, i) => i !== index),
    }));
  };

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (l) =>
        l.action.toLowerCase().includes(q) ||
        l.targetPath.toLowerCase().includes(q) ||
        l.actorUid.toLowerCase().includes(q)
    );
  }, [logs, logSearch]);

  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAdminUid.trim() || !newAdminEmail.trim()) {
      showToast('UID and verified email are required.', 'error');
      return;
    }
    setAddingAdmin(true);
    try {
      await setDoc(
        doc(db, 'adminUsers', newAdminUid.trim()),
        stripUndefined({
          uid: newAdminUid.trim(),
          email: newAdminEmail.trim().toLowerCase(),
          displayName: newAdminName.trim() || undefined,
          createdAt: serverTimestamp(),
        })
      );
      await writeAuditLog(
        `Granted admin access to ${newAdminEmail.trim()}`,
        `adminUsers/${newAdminUid.trim()}`
      );
      showToast('Admin user added.', 'success');
      setNewAdminUid('');
      setNewAdminEmail('');
      setNewAdminName('');
    } catch (err) {
      showToast(`Failed to add admin: ${parseFirestoreErrorMessage(err)}`, 'error');
    } finally {
      setAddingAdmin(false);
    }
  };

  const handleRemoveAdmin = async () => {
    if (!removeAdminTarget) return;
    try {
      await deleteDoc(doc(db, 'adminUsers', removeAdminTarget.uid));
      await writeAuditLog(
        `Revoked admin access for ${removeAdminTarget.email}`,
        `adminUsers/${removeAdminTarget.uid}`
      );
      showToast('Admin removed.', 'success');
      setRemoveAdminTarget(null);
    } catch (err) {
      showToast(`Remove failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    }
  };

  return (
    <div>
      <PageHeader
        title="Settings & Audit Logs"
        description="Configure appSettings/global, review immutable admin audit logs, and manage verified admin access."
      />

      <div className="mb-5">
        <FilterTabs
          value={tab}
          onChange={setTab}
          options={[
            { value: 'settings', label: 'App Settings' },
            { value: 'audit', label: 'Audit Logs', count: logs.length },
            { value: 'admins', label: 'Admin Users', count: admins.length + 1 },
          ]}
        />
      </div>

      {tab === 'settings' &&
        (settingsLoading ? (
          <TableSkeleton rows={5} />
        ) : (
          <form
            onSubmit={handleSaveSettings}
            className="bg-[#111118] border border-white/10 rounded-xl p-6 space-y-6"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className={LABEL_CLASS}>App Name</label>
                <input
                  type="text"
                  required
                  value={settings.appName}
                  onChange={(e) => setSettings((p) => ({ ...p, appName: e.target.value }))}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Currency Symbol</label>
                <input
                  type="text"
                  required
                  value={settings.currencySymbol}
                  onChange={(e) => setSettings((p) => ({ ...p, currencySymbol: e.target.value }))}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Support Email</label>
                <input
                  type="email"
                  value={settings.supportEmail || ''}
                  onChange={(e) => setSettings((p) => ({ ...p, supportEmail: e.target.value }))}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>WhatsApp Support URL</label>
                <input
                  type="url"
                  value={settings.whatsappSupportUrl || ''}
                  onChange={(e) =>
                    setSettings((p) => ({ ...p, whatsappSupportUrl: e.target.value }))
                  }
                  placeholder="https://wa.me/..."
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Minimum Deposit (PKR)</label>
                <input
                  type="number"
                  min={0}
                  value={settings.minDeposit}
                  onChange={(e) =>
                    setSettings((p) => ({ ...p, minDeposit: Number(e.target.value) }))
                  }
                  className={`${INPUT_CLASS} font-mono tabular-nums`}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Minimum Withdrawal (PKR)</label>
                <input
                  type="number"
                  min={0}
                  value={settings.minWithdrawal}
                  onChange={(e) =>
                    setSettings((p) => ({ ...p, minWithdrawal: Number(e.target.value) }))
                  }
                  className={`${INPUT_CLASS} font-mono tabular-nums`}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Cancellation Window (minutes)</label>
                <input
                  type="number"
                  min={0}
                  value={settings.cancellationWindowMinutes ?? 30}
                  onChange={(e) =>
                    setSettings((p) => ({
                      ...p,
                      cancellationWindowMinutes: Number(e.target.value),
                    }))
                  }
                  className={`${INPUT_CLASS} font-mono tabular-nums`}
                />
              </div>
              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-sm text-zinc-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.allowResultScreenshots}
                    onChange={(e) =>
                      setSettings((p) => ({ ...p, allowResultScreenshots: e.target.checked }))
                    }
                    className="accent-[#7C3AED] w-4 h-4"
                  />
                  Allow players to upload result screenshots
                </label>
              </div>
              <div className="md:col-span-2">
                <label className={LABEL_CLASS}>Global Tournament Rules</label>
                <textarea
                  rows={4}
                  value={settings.rulesText || ''}
                  onChange={(e) => setSettings((p) => ({ ...p, rulesText: e.target.value }))}
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div className="pt-4 border-t border-white/10 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display text-xl font-bold text-white">
                    FAQ Items ({(settings.faqItems || []).length}/30)
                  </h3>
                </div>
                <button type="button" onClick={addFaq} className={BTN_SECONDARY}>
                  <Plus className="w-4 h-4" />
                  Add FAQ
                </button>
              </div>

              {(settings.faqItems || []).map((faq, idx) => (
                <div
                  key={idx}
                  className="bg-[#09090D] border border-white/10 rounded-lg p-4 space-y-2.5"
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={faq.question}
                      onChange={(e) => updateFaq(idx, 'question', e.target.value)}
                      placeholder="Question"
                      className={INPUT_CLASS}
                    />
                    <button
                      type="button"
                      onClick={() => removeFaq(idx)}
                      aria-label="Remove FAQ"
                      className="p-2 rounded-lg border border-rose-500/25 text-rose-400 hover:bg-rose-500/10 shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={faq.answer}
                    onChange={(e) => updateFaq(idx, 'answer', e.target.value)}
                    placeholder="Answer"
                    className={INPUT_CLASS}
                  />
                </div>
              ))}
            </div>

            <div className="flex justify-end pt-4 border-t border-white/10">
              <button type="submit" disabled={savingSettings} className={BTN_PRIMARY}>
                {savingSettings ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                Save Global Settings
              </button>
            </div>
          </form>
        ))}

      {tab === 'audit' && (
        <div className="space-y-4">
          <SearchInput
            value={logSearch}
            onChange={setLogSearch}
            placeholder="Filter action, path, or actor UID..."
            className="w-full md:w-80"
          />
          <div className="bg-[#111118] border border-white/10 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-white/10 text-[11px] font-medium text-zinc-400">
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-4">Action</th>
                    <th className="py-3 px-4">Target Path</th>
                    <th className="py-3 px-4">Actor UID</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 text-xs">
                  {filteredLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 px-4 whitespace-nowrap text-zinc-400 tabular-nums">
                        {formatTimestamp(log.createdAt)}
                      </td>
                      <td className="py-3 px-4 text-white">{log.action}</td>
                      <td className="py-3 px-4 font-mono text-zinc-400">{log.targetPath}</td>
                      <td className="py-3 px-4 font-mono text-zinc-500">{log.actorUid}</td>
                    </tr>
                  ))}
                  {filteredLogs.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-10 text-center text-zinc-500">
                        No audit log entries match your filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'admins' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 bg-[#111118] border border-white/10 rounded-xl divide-y divide-white/5">
            <div className="p-5 flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-white">Primary Bootstrapped Admin</p>
                <p className="text-xs font-mono text-[#EAB308] mt-0.5">{BOOTSTRAP_ADMIN_EMAIL}</p>
              </div>
              <span className="text-xs text-zinc-500">Owner</span>
            </div>
            {admins.map((a) => (
              <div key={a.uid} className="p-5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-white truncate">
                    {a.displayName || a.email}
                  </p>
                  <p className="text-xs text-zinc-400 font-mono truncate">{a.email}</p>
                  <p className="text-[11px] text-zinc-500 font-mono truncate mt-0.5">
                    UID: {a.uid}
                  </p>
                </div>
                {isBootstrapAdmin && (
                  <button
                    type="button"
                    onClick={() => setRemoveAdminTarget(a)}
                    className="p-2 rounded-lg border border-rose-500/25 text-rose-400 hover:bg-rose-500/10"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <form
            onSubmit={handleAddAdmin}
            className="lg:col-span-5 bg-[#111118] border border-white/10 rounded-xl p-6 space-y-4"
          >
            <h3 className="font-display text-2xl font-bold text-white tracking-wide">
              Add Verified Admin
            </h3>
            <p className="text-xs text-zinc-400">
              Adds a document in <span className="font-mono">adminUsers/{'{uid}'}</span>. The user must sign in with a verified Google email.
            </p>
            <div>
              <label className={LABEL_CLASS}>Firebase Auth UID *</label>
              <input
                type="text"
                required
                value={newAdminUid}
                onChange={(e) => setNewAdminUid(e.target.value)}
                className={`${INPUT_CLASS} font-mono`}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Email *</label>
              <input
                type="email"
                required
                value={newAdminEmail}
                onChange={(e) => setNewAdminEmail(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Display Name (optional)</label>
              <input
                type="text"
                value={newAdminName}
                onChange={(e) => setNewAdminName(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
            <button type="submit" disabled={addingAdmin} className={`${BTN_PRIMARY} w-full`}>
              {addingAdmin ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldPlus className="w-4 h-4" />
              )}
              Grant Admin Access
            </button>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(removeAdminTarget)}
        onClose={() => setRemoveAdminTarget(null)}
        onConfirm={handleRemoveAdmin}
        variant="danger"
        confirmLabel="Revoke Access"
        title="Revoke Admin Privileges?"
        description={`Remove ${removeAdminTarget?.email || ''} from /adminUsers. They will immediately lose access to the Admin Panel.`}
      />
    </div>
  );
}
