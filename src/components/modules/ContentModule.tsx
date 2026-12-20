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
  serverTimestamp,
} from 'firebase/firestore';
import { Plus, Pencil, Trash2, Upload, Pin, Loader2 } from 'lucide-react';
import {
  db,
  makeSafeId,
  stripUndefined,
  uploadAsset,
  writeAuditLog,
  formatTimestamp,
  parseFirestoreErrorMessage,
} from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  PageHeader,
  FilterTabs,
  StatusText,
  EmptyState,
  TableSkeleton,
  SafeImage,
  INPUT_CLASS,
  LABEL_CLASS,
  BTN_PRIMARY,
  BTN_SECONDARY,
} from '../ui/Primitives';
import { Modal } from '../ui/Modal';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import type {
  Banner,
  Announcement,
  AnnouncementPriority,
  Tournament,
} from '../../types/firestore';

export function ContentModule() {
  const { authReady, isAdmin } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<'banners' | 'announcements'>('banners');
  const [banners, setBanners] = useState<Banner[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [loading, setLoading] = useState(true);

  // Banner form state
  const [bannerOpen, setBannerOpen] = useState(false);
  const [editingBanner, setEditingBanner] = useState<Banner | null>(null);
  const [bTitle, setBTitle] = useState('');
  const [bSubtitle, setBSubtitle] = useState('');
  const [bImageUrl, setBImageUrl] = useState('');
  const [bCtaLabel, setBCtaLabel] = useState('Join Now');
  const [bTargetTournamentId, setBTargetTournamentId] = useState('');
  const [bOrder, setBOrder] = useState(1);
  const [bActive, setBActive] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [savingBanner, setSavingBanner] = useState(false);

  // Announcement form state
  const [annOpen, setAnnOpen] = useState(false);
  const [editingAnn, setEditingAnn] = useState<Announcement | null>(null);
  const [aTitle, setATitle] = useState('');
  const [aBody, setABody] = useState('');
  const [aPriority, setAPriority] = useState<AnnouncementPriority>('normal');
  const [aPinned, setAPinned] = useState(false);
  const [aActive, setAActive] = useState(true);
  const [savingAnn, setSavingAnn] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<{
    collection: 'banners' | 'announcements';
    id: string;
    label: string;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!authReady || !isAdmin) return;
    const unsubB = onSnapshot(
      query(collection(db, 'banners'), orderBy('order', 'asc'), limit(40)),
      (snap) => {
        setBanners(snap.docs.map((d) => ({ ...(d.data() as Banner), id: d.id })));
        setLoading(false);
      }
    );
    const unsubA = onSnapshot(
      query(collection(db, 'announcements'), orderBy('createdAt', 'desc'), limit(50)),
      (snap) => {
        setAnnouncements(snap.docs.map((d) => ({ ...(d.data() as Announcement), id: d.id })));
      }
    );
    const unsubT = onSnapshot(
      query(collection(db, 'tournaments'), orderBy('createdAt', 'desc'), limit(40)),
      (snap) => {
        setTournaments(snap.docs.map((d) => ({ ...(d.data() as Tournament), id: d.id })));
      }
    );
    return () => {
      unsubB();
      unsubA();
      unsubT();
    };
  }, [authReady, isAdmin]);

  const openCreateBanner = () => {
    setEditingBanner(null);
    setBTitle('');
    setBSubtitle('');
    setBImageUrl('');
    setBCtaLabel('Join Now');
    setBTargetTournamentId('');
    setBOrder(banners.length + 1);
    setBActive(true);
    setBannerOpen(true);
  };

  const openEditBanner = (b: Banner) => {
    setEditingBanner(b);
    setBTitle(b.title);
    setBSubtitle(b.subtitle);
    setBImageUrl(b.imageUrl);
    setBCtaLabel(b.ctaLabel || '');
    setBTargetTournamentId(b.targetTournamentId || '');
    setBOrder(b.order);
    setBActive(b.active);
    setBannerOpen(true);
  };

  const handleBannerUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('Select a valid image file.', 'error');
      return;
    }
    setUploading(true);
    setUploadPct(0);
    try {
      const url = await uploadAsset('banners', file, setUploadPct);
      setBImageUrl(url);
      showToast('Banner image uploaded.', 'success');
    } catch (err) {
      showToast(`Upload failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleSaveBanner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bTitle.trim() || !bImageUrl.trim()) {
      showToast('Title and image URL are required.', 'error');
      return;
    }
    setSavingBanner(true);
    const id = editingBanner ? editingBanner.id : makeSafeId('bnr');
    try {
      const payload = stripUndefined({
        id,
        title: bTitle.trim(),
        subtitle: bSubtitle.trim(),
        imageUrl: bImageUrl.trim(),
        ctaLabel: bCtaLabel.trim() || undefined,
        targetTournamentId: bTargetTournamentId || undefined,
        order: Math.max(0, Math.floor(Number(bOrder) || 0)),
        active: bActive,
        createdAt: editingBanner?.createdAt ?? serverTimestamp(),
      });
      await setDoc(doc(db, 'banners', id), payload, { merge: true });
      await writeAuditLog(
        `${editingBanner ? 'Updated' : 'Created'} banner "${bTitle.trim()}"`,
        `banners/${id}`
      );
      showToast(editingBanner ? 'Banner updated.' : 'Banner published.', 'success');
      setBannerOpen(false);
    } catch (err) {
      showToast(`Save failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    } finally {
      setSavingBanner(false);
    }
  };

  const openCreateAnn = () => {
    setEditingAnn(null);
    setATitle('');
    setABody('');
    setAPriority('normal');
    setAPinned(false);
    setAActive(true);
    setAnnOpen(true);
  };

  const openEditAnn = (a: Announcement) => {
    setEditingAnn(a);
    setATitle(a.title);
    setABody(a.body);
    setAPriority(a.priority);
    setAPinned(a.pinned);
    setAActive(a.active);
    setAnnOpen(true);
  };

  const handleSaveAnn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aTitle.trim() || !aBody.trim()) {
      showToast('Title and message body are required.', 'error');
      return;
    }
    setSavingAnn(true);
    const id = editingAnn ? editingAnn.id : makeSafeId('ann');
    try {
      const payload = stripUndefined({
        id,
        title: aTitle.trim(),
        body: aBody.trim(),
        priority: aPriority,
        pinned: aPinned,
        active: aActive,
        createdAt: editingAnn?.createdAt ?? serverTimestamp(),
      });
      await setDoc(doc(db, 'announcements', id), payload, { merge: true });
      await writeAuditLog(
        `${editingAnn ? 'Updated' : 'Created'} announcement "${aTitle.trim()}"`,
        `announcements/${id}`
      );
      showToast(editingAnn ? 'Announcement updated.' : 'Announcement published.', 'success');
      setAnnOpen(false);
    } catch (err) {
      showToast(`Save failed: ${parseFirestoreErrorMessage(err)}`, 'error');
    } finally {
      setSavingAnn(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteDoc(doc(db, deleteTarget.collection, deleteTarget.id));
      await writeAuditLog(
        `Deleted ${deleteTarget.collection.slice(0, -1)} "${deleteTarget.label}"`,
        `${deleteTarget.collection}/${deleteTarget.id}`
      );
      showToast('Item deleted.', 'success');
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
        title="Banners & Announcements"
        description="Manage home hero banners (with Firebase Storage uploads) and pinned news announcements."
        actions={
          tab === 'banners' ? (
            <button type="button" onClick={openCreateBanner} className={BTN_PRIMARY}>
              <Plus className="w-4 h-4" />
              Add Banner
            </button>
          ) : (
            <button type="button" onClick={openCreateAnn} className={BTN_PRIMARY}>
              <Plus className="w-4 h-4" />
              New Announcement
            </button>
          )
        }
      />

      <div className="mb-5">
        <FilterTabs
          value={tab}
          onChange={setTab}
          options={[
            { value: 'banners', label: 'Hero Banners', count: banners.length },
            { value: 'announcements', label: 'Announcements', count: announcements.length },
          ]}
        />
      </div>

      {loading ? (
        <TableSkeleton rows={4} />
      ) : tab === 'banners' ? (
        banners.length === 0 ? (
          <EmptyState
            title="No banners configured"
            description="Upload a promotional banner to highlight featured tournaments in the player app."
            action={
              <button type="button" onClick={openCreateBanner} className={BTN_PRIMARY}>
                <Plus className="w-4 h-4" />
                Add First Banner
              </button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {banners.map((b) => (
              <div
                key={b.id}
                className="bg-[#111118] border border-white/10 rounded-xl overflow-hidden flex flex-col"
              >
                <div className="aspect-[16/7] bg-[#09090D] border-b border-white/10">
                  <SafeImage
                    src={b.imageUrl}
                    alt={b.title}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-5 flex-1 flex flex-col gap-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="font-display text-2xl font-bold text-white leading-tight">
                        {b.title}
                      </h3>
                      <p className="text-xs text-zinc-400 mt-1">{b.subtitle}</p>
                    </div>
                    <StatusText status={b.active ? 'active' : 'closed'} />
                  </div>
                  <p className="text-xs text-zinc-500">
                    Order #{b.order}
                    {b.ctaLabel ? ` · CTA: ${b.ctaLabel}` : ''}
                    {b.targetTournamentId ? ` · Target: ${b.targetTournamentId}` : ''}
                  </p>
                  <div className="mt-auto pt-3 border-t border-white/10 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => updateDoc(doc(db, 'banners', b.id), { active: !b.active })}
                      className="text-xs font-medium text-zinc-300 hover:text-white"
                    >
                      {b.active ? 'Hide' : 'Publish'}
                    </button>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditBanner(b)}
                        aria-label={`Edit banner ${b.title}`}
                        className="p-1.5 rounded-lg border border-white/10 text-zinc-300 hover:text-white hover:bg-white/5"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDeleteTarget({ collection: 'banners', id: b.id, label: b.title })
                        }
                        aria-label={`Delete banner ${b.title}`}
                        className="p-1.5 rounded-lg border border-rose-500/25 text-rose-400 hover:bg-rose-500/10"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
      ) : announcements.length === 0 ? (
        <EmptyState
          title="No announcements yet"
          description="Post maintenance notices, rule updates, or seasonal event announcements."
          action={
            <button type="button" onClick={openCreateAnn} className={BTN_PRIMARY}>
              <Plus className="w-4 h-4" />
              New Announcement
            </button>
          }
        />
      ) : (
        <div className="bg-[#111118] border border-white/10 rounded-xl divide-y divide-white/5">
          {announcements.map((a) => (
            <div key={a.id} className="p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-display text-xl font-bold text-white tracking-wide">
                    {a.title}
                  </h3>
                  {a.pinned && (
                    <span className="inline-flex items-center gap-1 text-xs text-[#EAB308]">
                      <Pin className="w-3.5 h-3.5" /> Pinned
                    </span>
                  )}
                </div>
                <p className="text-sm text-zinc-300 mt-1 leading-relaxed">{a.body}</p>
                <p className="text-xs text-zinc-500 mt-2 capitalize">
                  Priority: {a.priority} · {a.active ? 'Active' : 'Hidden'} ·{' '}
                  {formatTimestamp(a.createdAt)}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => openEditAnn(a)}
                  className="p-1.5 rounded-lg border border-white/10 text-zinc-300 hover:text-white hover:bg-white/5"
                >
                  <Pencil className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDeleteTarget({ collection: 'announcements', id: a.id, label: a.title })
                  }
                  className="p-1.5 rounded-lg border border-rose-500/25 text-rose-400 hover:bg-rose-500/10"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Banner Modal */}
      <Modal
        open={bannerOpen}
        onClose={() => !savingBanner && setBannerOpen(false)}
        title={editingBanner ? 'Edit Banner' : 'Add Banner'}
      >
        <form onSubmit={handleSaveBanner} className="space-y-4">
          <div>
            <label className={LABEL_CLASS}>Title *</label>
            <input
              type="text"
              required
              value={bTitle}
              onChange={(e) => setBTitle(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label className={LABEL_CLASS}>Subtitle</label>
            <input
              type="text"
              value={bSubtitle}
              onChange={(e) => setBSubtitle(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <div className="space-y-2">
            <label className={LABEL_CLASS}>Banner Image (Storage upload or URL) *</label>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="url"
                required
                value={bImageUrl}
                onChange={(e) => setBImageUrl(e.target.value)}
                placeholder="https://..."
                className={`${INPUT_CLASS} flex-1`}
              />
              <label className={`${BTN_SECONDARY} cursor-pointer`}>
                {uploading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {uploadPct}%
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4" />
                    Upload
                  </>
                )}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={uploading}
                  onChange={handleBannerUpload}
                />
              </label>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={LABEL_CLASS}>CTA Label</label>
              <input
                type="text"
                value={bCtaLabel}
                onChange={(e) => setBCtaLabel(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className={LABEL_CLASS}>Order</label>
              <input
                type="number"
                min={0}
                value={bOrder}
                onChange={(e) => setBOrder(Number(e.target.value))}
                className={`${INPUT_CLASS} font-mono tabular-nums`}
              />
            </div>
          </div>
          <div>
            <label className={LABEL_CLASS}>Link to Tournament (optional)</label>
            <select
              value={bTargetTournamentId}
              onChange={(e) => setBTargetTournamentId(e.target.value)}
              className={INPUT_CLASS}
            >
              <option value="">None</option>
              {tournaments.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          </div>
          <label className="inline-flex items-center gap-2 text-sm text-zinc-200 cursor-pointer">
            <input
              type="checkbox"
              checked={bActive}
              onChange={(e) => setBActive(e.target.checked)}
              className="accent-[#7C3AED] w-4 h-4"
            />
            Active in player app
          </label>
          <div className="flex justify-end gap-2.5 pt-3 border-t border-white/10">
            <button type="button" onClick={() => setBannerOpen(false)} className={BTN_SECONDARY}>
              Cancel
            </button>
            <button type="submit" disabled={savingBanner || uploading} className={BTN_PRIMARY}>
              {savingBanner && <Loader2 className="w-4 h-4 animate-spin" />}
              Save Banner
            </button>
          </div>
        </form>
      </Modal>

      {/* Announcement Modal */}
      <Modal
        open={annOpen}
        onClose={() => !savingAnn && setAnnOpen(false)}
        title={editingAnn ? 'Edit Announcement' : 'New Announcement'}
      >
        <form onSubmit={handleSaveAnn} className="space-y-4">
          <div>
            <label className={LABEL_CLASS}>Title *</label>
            <input
              type="text"
              required
              value={aTitle}
              onChange={(e) => setATitle(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label className={LABEL_CLASS}>Message Body *</label>
            <textarea
              required
              rows={4}
              value={aBody}
              onChange={(e) => setABody(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label className={LABEL_CLASS}>Priority</label>
            <select
              value={aPriority}
              onChange={(e) => setAPriority(e.target.value as AnnouncementPriority)}
              className={INPUT_CLASS}
            >
              <option value="normal">Normal</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </select>
          </div>
          <div className="flex items-center gap-6">
            <label className="inline-flex items-center gap-2 text-sm text-zinc-200 cursor-pointer">
              <input
                type="checkbox"
                checked={aPinned}
                onChange={(e) => setAPinned(e.target.checked)}
                className="accent-[#7C3AED] w-4 h-4"
              />
              Pinned
            </label>
            <label className="inline-flex items-center gap-2 text-sm text-zinc-200 cursor-pointer">
              <input
                type="checkbox"
                checked={aActive}
                onChange={(e) => setAActive(e.target.checked)}
                className="accent-[#7C3AED] w-4 h-4"
              />
              Active
            </label>
          </div>
          <div className="flex justify-end gap-2.5 pt-3 border-t border-white/10">
            <button type="button" onClick={() => setAnnOpen(false)} className={BTN_SECONDARY}>
              Cancel
            </button>
            <button type="submit" disabled={savingAnn} className={BTN_PRIMARY}>
              {savingAnn && <Loader2 className="w-4 h-4 animate-spin" />}
              Save Announcement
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
        confirmLabel="Delete"
        title={`Delete "${deleteTarget?.label || ''}"?`}
        description="This item will be removed from the player app immediately."
      />
    </div>
  );
}
