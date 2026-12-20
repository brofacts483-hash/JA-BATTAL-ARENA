import React, { useEffect, useState } from 'react';
import {
  collection,
  doc,
  query,
  orderBy,
  limit,
  onSnapshot,
  setDoc,
  updateDoc,
  deleteDoc,
} from 'firebase/firestore';
import { Plus, Pencil, Trash2, Copy, Loader2 } from 'lucide-react';
import {
  db,
  makeSafeId,
  stripUndefined,
  writeAuditLog,
  formatCurrency,
  parseFirestoreErrorMessage,
} from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  PageHeader,
  StatusText,
  EmptyState,
  TableSkeleton,
  INPUT_CLASS,
  LABEL_CLASS,
  BTN_PRIMARY,
  BTN_SECONDARY,
} from '../ui/Primitives';
import { Modal } from '../ui/Modal';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import type { PaymentMethod, PaymentMethodType } from '../../types/firestore';

const DEFAULT_FORM = {
  name: '',
  type: 'both' as PaymentMethodType,
  accountTitle: '',
  accountNumber: '',
  instructions: '',
  minAmount: 100,
  maxAmount: 50000,
  order: 1,
  active: true,
};

export function PaymentMethodsModule() {
  const { authReady, isAdmin } = useAuth();
  const { showToast } = useToast();

  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PaymentMethod | null>(null);
  const [form, setForm] = useState(DEFAULT_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<PaymentMethod | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!authReady || !isAdmin) return;
    const q = query(collection(db, 'paymentMethods'), orderBy('order', 'asc'), limit(50));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setMethods(snap.docs.map((d) => ({ ...(d.data() as PaymentMethod), id: d.id })));
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        showToast(`Failed to load payment methods: ${parseFirestoreErrorMessage(err)}`, 'error');
      }
    );
    return unsub;
  }, [authReady, isAdmin, showToast]);

  const openCreate = () => {
    setEditing(null);
    setForm({ ...DEFAULT_FORM, order: methods.length + 1 });
    setFormOpen(true);
  };

  const openEdit = (m: PaymentMethod) => {
    setEditing(m);
    setForm({
      name: m.name,
      type: m.type,
      accountTitle: m.accountTitle,
      accountNumber: m.accountNumber,
      instructions: m.instructions || '',
      minAmount: m.minAmount,
      maxAmount: m.maxAmount,
      order: m.order,
      active: m.active,
    });
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.accountTitle.trim() || !form.accountNumber.trim()) {
      showToast('Name, account title, and account number are required.', 'error');
      return;
    }
    setSaving(true);
    const id = editing ? editing.id : makeSafeId('pm');
    try {
      const payload = stripUndefined({
        id,
        name: form.name.trim(),
        type: form.type,
        accountTitle: form.accountTitle.trim(),
        accountNumber: form.accountNumber.trim(),
        instructions: form.instructions.trim() || undefined,
        minAmount: Math.max(0, Number(form.minAmount) || 0),
        maxAmount: Math.max(0, Number(form.maxAmount) || 0),
        order: Math.max(0, Math.floor(Number(form.order) || 0)),
        active: Boolean(form.active),
      });
      await setDoc(doc(db, 'paymentMethods', id), payload);
      await writeAuditLog(
        `${editing ? 'Updated' : 'Created'} payment method "${form.name.trim()}"`,
        `paymentMethods/${id}`
      );
      showToast(editing ? 'Payment method updated.' : 'Payment method added.', 'success');
      setFormOpen(false);
    } catch (err) {
      showToast(`Save failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (m: PaymentMethod) => {
    try {
      await updateDoc(doc(db, 'paymentMethods', m.id), { active: !m.active });
      await writeAuditLog(
        `${!m.active ? 'Enabled' : 'Disabled'} payment method "${m.name}"`,
        `paymentMethods/${m.id}`
      );
      showToast(`${m.name} ${!m.active ? 'enabled' : 'disabled'}.`, 'success');
    } catch (err) {
      showToast(`Update failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteDoc(doc(db, 'paymentMethods', deleteTarget.id));
      await writeAuditLog(
        `Deleted payment method "${deleteTarget.name}"`,
        `paymentMethods/${deleteTarget.id}`
      );
      showToast('Payment method deleted.', 'success');
      setDeleteTarget(null);
    } catch (err) {
      showToast(`Delete failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Payment Methods"
        description="Configure EasyPaisa, JazzCash, and bank accounts displayed in the player deposit and withdrawal flows."
        actions={
          <button type="button" onClick={openCreate} className={BTN_PRIMARY}>
            <Plus className="w-4 h-4" />
            Add Method
          </button>
        }
      />

      {loading ? (
        <TableSkeleton rows={4} />
      ) : methods.length === 0 ? (
        <EmptyState
          title="No payment methods configured"
          description="Add your EasyPaisa, JazzCash, or bank transfer account so players can deposit and withdraw."
          action={
            <button type="button" onClick={openCreate} className={BTN_PRIMARY}>
              <Plus className="w-4 h-4" />
              Add First Method
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {methods.map((m) => (
            <div
              key={m.id}
              className="bg-[#111118] border border-white/10 rounded-xl p-5 flex flex-col gap-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-display text-2xl font-bold text-white tracking-wide leading-none">
                    {m.name}
                  </h3>
                  <p className="text-xs text-zinc-400 mt-1 capitalize">
                    {m.type} · Order #{m.order}
                  </p>
                </div>
                <StatusText status={m.active ? 'active' : 'closed'} />
              </div>

              <div className="bg-[#09090D] border border-white/10 rounded-lg p-3.5 space-y-1.5 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-zinc-500">Account Title</span>
                  <span className="text-zinc-100 font-medium">{m.accountTitle}</span>
                </div>
                <div className="flex justify-between gap-2 items-center">
                  <span className="text-zinc-500">Account Number</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(m.accountNumber);
                      showToast('Copied account number.', 'success');
                    }}
                    className="inline-flex items-center gap-1 font-mono tabular-nums text-[#EAB308] hover:text-white"
                  >
                    {m.accountNumber}
                    <Copy className="w-3 h-3" />
                  </button>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-zinc-500">Limits</span>
                  <span className="font-mono tabular-nums text-zinc-300">
                    {formatCurrency(m.minAmount)} – {formatCurrency(m.maxAmount)}
                  </span>
                </div>
              </div>

              {m.instructions && (
                <p className="text-xs text-zinc-400 leading-relaxed line-clamp-2">
                  {m.instructions}
                </p>
              )}

              <div className="mt-auto pt-3 border-t border-white/10 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => toggleActive(m)}
                  className="text-xs font-medium text-zinc-300 hover:text-white transition-colors"
                >
                  {m.active ? 'Disable' : 'Enable'}
                </button>
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openEdit(m)}
                    aria-label={`Edit ${m.name}`}
                    className="p-1.5 rounded-lg border border-white/10 text-zinc-300 hover:text-white hover:bg-white/5"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(m)}
                    aria-label={`Delete ${m.name}`}
                    className="p-1.5 rounded-lg border border-rose-500/25 text-rose-400 hover:bg-rose-500/10"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={formOpen}
        onClose={() => !saving && setFormOpen(false)}
        title={editing ? 'Edit Payment Method' : 'Add Payment Method'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={LABEL_CLASS}>Provider Name *</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="EasyPaisa"
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Usage Type</label>
              <select
                value={form.type}
                onChange={(e) =>
                  setForm((p) => ({ ...p, type: e.target.value as PaymentMethodType }))
                }
                className={INPUT_CLASS}
              >
                <option value="both">Deposit &amp; Withdrawal</option>
                <option value="deposit">Deposit Only</option>
                <option value="withdrawal">Withdrawal Only</option>
              </select>
            </div>
            <div>
              <label className={LABEL_CLASS}>Account Title *</label>
              <input
                type="text"
                required
                value={form.accountTitle}
                onChange={(e) => setForm((p) => ({ ...p, accountTitle: e.target.value }))}
                placeholder="JA Battle Esports"
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Account / IBAN Number *</label>
              <input
                type="text"
                required
                value={form.accountNumber}
                onChange={(e) => setForm((p) => ({ ...p, accountNumber: e.target.value }))}
                placeholder="03001234567"
                className={`${INPUT_CLASS} font-mono tabular-nums`}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Min Amount (PKR)</label>
              <input
                type="number"
                min={0}
                value={form.minAmount}
                onChange={(e) => setForm((p) => ({ ...p, minAmount: Number(e.target.value) }))}
                className={`${INPUT_CLASS} font-mono tabular-nums`}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Max Amount (PKR)</label>
              <input
                type="number"
                min={0}
                value={form.maxAmount}
                onChange={(e) => setForm((p) => ({ ...p, maxAmount: Number(e.target.value) }))}
                className={`${INPUT_CLASS} font-mono tabular-nums`}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Display Order</label>
              <input
                type="number"
                min={0}
                value={form.order}
                onChange={(e) => setForm((p) => ({ ...p, order: Number(e.target.value) }))}
                className={`${INPUT_CLASS} font-mono tabular-nums`}
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="inline-flex items-center gap-2 text-sm text-zinc-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) => setForm((p) => ({ ...p, active: e.target.checked }))}
                  className="accent-[#7C3AED] w-4 h-4"
                />
                Active in player app
              </label>
            </div>
            <div className="sm:col-span-2">
              <label className={LABEL_CLASS}>Instructions (optional)</label>
              <textarea
                rows={2}
                value={form.instructions}
                onChange={(e) => setForm((p) => ({ ...p, instructions: e.target.value }))}
                placeholder="Send exact amount and submit the 12-digit transaction ID with screenshot."
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-3 border-t border-white/10">
            <button type="button" onClick={() => setFormOpen(false)} className={BTN_SECONDARY}>
              Cancel
            </button>
            <button type="submit" disabled={saving} className={BTN_PRIMARY}>
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {editing ? 'Save Changes' : 'Add Method'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => !deleting && setDeleteTarget(null)}
        onConfirm={handleDelete}
        loading={deleting}
        variant="danger"
        confirmLabel="Delete Method"
        title={`Delete ${deleteTarget?.name || 'Payment Method'}?`}
        description="This removes the method from the player app immediately. Existing deposit and withdrawal records are not affected."
      />
    </div>
  );
}
