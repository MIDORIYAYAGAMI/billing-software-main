import { useState, useEffect, useCallback, useId } from 'react';
import {
  Trash2,
  AlertTriangle,
  X,
  Calendar,
  Clock,
  ShieldAlert,
  Loader2,
  CheckCircle2,
} from 'lucide-react';
import { api } from '../utils/api';
import { toast } from 'sonner';
import { MONO, inr } from '../lib/design-system';

interface DeleteSalesHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

type DeleteMode = 'days' | 'months' | 'range' | 'all';

interface DeletePreview {
  count: number;
  totalAmount: number;
  oldestDate: string | null;
  newestDate: string | null;
}

export function DeleteSalesHistoryModal({
  isOpen,
  onClose,
  onSuccess,
}: DeleteSalesHistoryModalProps) {
  const confirmInputId = useId();
  const [mode, setMode] = useState<DeleteMode>('days');
  const [days, setDays] = useState<number>(30);
  const [months, setMonths] = useState<number>(3);
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');

  const [preview, setPreview] = useState<DeletePreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [confirmText, setConfirmText] = useState('');

  // Fetch preview of what will be deleted
  const fetchPreview = useCallback(async () => {
    if (!isOpen) return;
    setLoadingPreview(true);
    try {
      const payload: Record<string, any> = { mode };
      if (mode === 'days') payload.days = days;
      if (mode === 'months') payload.months = months;
      if (mode === 'range') {
        payload.startDate = startDate;
        payload.endDate = endDate;
      }

      const res = await api.post<DeletePreview>('/bills/preview-delete', payload);
      setPreview(res);
    } catch (err: any) {
      console.warn('Could not fetch delete preview:', err);
      setPreview(null);
    } finally {
      setLoadingPreview(false);
    }
  }, [isOpen, mode, days, months, startDate, endDate]);

  useEffect(() => {
    if (isOpen) {
      const timer = setTimeout(() => {
        fetchPreview();
      }, 200);
      return () => clearTimeout(timer);
    }
  }, [isOpen, fetchPreview]);

  // Reset confirmation state when mode or parameters change
  useEffect(() => {
    setConfirmed(false);
    setConfirmText('');
  }, [mode, days, months, startDate, endDate]);

  if (!isOpen) return null;

  const handleExecuteDelete = async () => {
    if (preview && preview.count === 0) {
      toast.info('No bills match this criteria to delete.');
      return;
    }

    if (mode === 'all' && confirmText.trim().toUpperCase() !== 'DELETE') {
      toast.error('Please type DELETE to confirm purging all sales history.');
      return;
    }

    setIsDeleting(true);
    try {
      const payload: Record<string, any> = { mode };
      if (mode === 'days') payload.days = days;
      if (mode === 'months') payload.months = months;
      if (mode === 'range') {
        payload.startDate = startDate;
        payload.endDate = endDate;
      }

      const result = await api.post<{
        success: boolean;
        deletedCount: number;
        deletedAmount: number;
        message: string;
      }>('/bills/delete-history', payload);

      toast.success(result.message || 'Sales history deleted successfully');
      if (onSuccess) onSuccess();
      onClose();
    } catch (err: any) {
      toast.error(err.message || 'Failed to delete sales history');
    } finally {
      setIsDeleting(false);
    }
  };

  const isConfirmValid =
    mode === 'all'
      ? confirmText.trim().toUpperCase() === 'DELETE'
      : confirmed;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        className="w-full max-w-xl rounded-2xl overflow-hidden shadow-2xl flex flex-col max-h-[92vh] border animate-in fade-in zoom-in-95 duration-200"
        style={{
          background: 'var(--panel)',
          borderColor: 'var(--border)',
          color: 'var(--ink)',
        }}
      >
        {/* Header */}
        <div
          className="px-6 py-4 flex items-center justify-between shrink-0"
          style={{ borderBottom: '1px solid var(--rule2)' }}
        >
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-400">
              <Trash2 size={18} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-[var(--ink)]">
                  Delete Sales History
                </h2>
                <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded bg-red-500/15 text-red-400 border border-red-500/30 flex items-center gap-1">
                  <ShieldAlert size={10} />
                  Owner Only
                </span>
              </div>
              <p className="text-xs text-[var(--ink3)] mt-0.5">
                Permanently purge past bills and sales records by days or months
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--ink3)] hover:text-[var(--ink)] hover:bg-[var(--sub)] transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5">
          {/* Mode Selector Tabs */}
          <div>
            <label className="block text-xs font-semibold text-[var(--ink2)] uppercase tracking-wider mb-2">
              Deletion Criteria
            </label>
            <div
              className="grid grid-cols-4 p-1 rounded-xl border text-xs font-semibold"
              style={{
                background: 'var(--sub)',
                borderColor: 'var(--border2)',
              }}
            >
              {[
                { id: 'days', label: 'By Days' },
                { id: 'months', label: 'By Months' },
                { id: 'range', label: 'Date Range' },
                { id: 'all', label: 'All Time' },
              ].map((tab) => {
                const active = mode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setMode(tab.id as DeleteMode)}
                    className={`py-2 px-3 rounded-lg transition-all text-center cursor-pointer ${
                      active
                        ? 'bg-[var(--panel)] text-[var(--ink)] font-bold shadow-sm border border-[var(--border)]'
                        : 'text-[var(--ink3)] hover:text-[var(--ink)]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Mode-specific Controls */}
          {mode === 'days' && (
            <div
              className="p-4 rounded-xl border space-y-3"
              style={{ background: 'var(--sub)', borderColor: 'var(--border2)' }}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
                  <Clock size={14} className="text-amber-500" />
                  Delete bills older than:
                </span>
                <span
                  className="text-xs font-bold text-amber-400"
                  style={{ fontFamily: MONO }}
                >
                  {days} Days
                </span>
              </div>

              {/* Quick Preset Buttons */}
              <div className="flex flex-wrap gap-2">
                {[7, 14, 30, 45, 60, 90, 180].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDays(d)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                      days === d
                        ? 'bg-amber-500/20 border-amber-500/40 text-amber-300 font-bold'
                        : 'bg-[var(--panel)] border-[var(--border2)] text-[var(--ink2)] hover:text-[var(--ink)]'
                    }`}
                    style={{ fontFamily: MONO }}
                  >
                    &gt; {d} Days
                  </button>
                ))}
              </div>

              {/* Custom Number Input */}
              <div className="pt-1 flex items-center gap-2">
                <span className="text-xs text-[var(--ink3)]">Or custom days:</span>
                <input
                  type="number"
                  min={1}
                  max={3650}
                  value={days}
                  onChange={(e) => setDays(Math.max(1, parseInt(e.target.value) || 1))}
                  className="w-24 px-3 py-1.5 rounded-lg text-xs border text-center font-bold focus:outline-none"
                  style={{
                    background: 'var(--panel)',
                    borderColor: 'var(--border2)',
                    color: 'var(--ink)',
                    fontFamily: MONO,
                  }}
                />
                <span className="text-xs text-[var(--ink3)]">days ago</span>
              </div>
            </div>
          )}

          {mode === 'months' && (
            <div
              className="p-4 rounded-xl border space-y-3"
              style={{ background: 'var(--sub)', borderColor: 'var(--border2)' }}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
                  <Calendar size={14} className="text-amber-500" />
                  Delete bills older than:
                </span>
                <span
                  className="text-xs font-bold text-amber-400"
                  style={{ fontFamily: MONO }}
                >
                  {months} Month{months > 1 ? 's' : ''}
                </span>
              </div>

              {/* Quick Preset Buttons */}
              <div className="flex flex-wrap gap-2">
                {[
                  { m: 1, label: '1 Month (30d)' },
                  { m: 2, label: '2 Months (60d)' },
                  { m: 3, label: '3 Months (90d)' },
                  { m: 6, label: '6 Months (Half-Year)' },
                  { m: 12, label: '1 Year (12m)' },
                  { m: 24, label: '2 Years (24m)' },
                ].map((item) => (
                  <button
                    key={item.m}
                    type="button"
                    onClick={() => setMonths(item.m)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                      months === item.m
                        ? 'bg-amber-500/20 border-amber-500/40 text-amber-300 font-bold'
                        : 'bg-[var(--panel)] border-[var(--border2)] text-[var(--ink2)] hover:text-[var(--ink)]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {/* Custom Number Input */}
              <div className="pt-1 flex items-center gap-2">
                <span className="text-xs text-[var(--ink3)]">Or custom months:</span>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={months}
                  onChange={(e) => setMonths(Math.max(1, parseInt(e.target.value) || 1))}
                  className="w-24 px-3 py-1.5 rounded-lg text-xs border text-center font-bold focus:outline-none"
                  style={{
                    background: 'var(--panel)',
                    borderColor: 'var(--border2)',
                    color: 'var(--ink)',
                    fontFamily: MONO,
                  }}
                />
                <span className="text-xs text-[var(--ink3)]">months ago</span>
              </div>
            </div>
          )}

          {mode === 'range' && (
            <div
              className="p-4 rounded-xl border space-y-3"
              style={{ background: 'var(--sub)', borderColor: 'var(--border2)' }}
            >
              <div className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
                <Calendar size={14} className="text-blue-400" />
                Select date range to purge:
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-[var(--ink3)] mb-1">
                    Start Date
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border focus:outline-none"
                    style={{
                      background: 'var(--panel)',
                      borderColor: 'var(--border2)',
                      color: 'var(--ink)',
                      fontFamily: MONO,
                    }}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[var(--ink3)] mb-1">
                    End Date
                  </label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border focus:outline-none"
                    style={{
                      background: 'var(--panel)',
                      borderColor: 'var(--border2)',
                      color: 'var(--ink)',
                      fontFamily: MONO,
                    }}
                  />
                </div>
              </div>
            </div>
          )}

          {mode === 'all' && (
            <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs leading-relaxed space-y-2">
              <div className="flex items-center gap-2 font-bold text-red-400">
                <AlertTriangle size={16} />
                Extreme Danger: Complete Sales Purge
              </div>
              <p>
                This will delete <strong>ALL</strong> past and present bills across the entire
                system. Sales tallies, line items, and invoice history will be cleared.
              </p>
            </div>
          )}

          {/* Live Preview Card */}
          <div
            className="p-4 rounded-xl border relative"
            style={{
              background: 'var(--panel)',
              borderColor: 'var(--border2)',
            }}
          >
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
                <CheckCircle2 size={14} className="text-emerald-400" />
                Impact Preview
              </span>
              {loadingPreview && (
                <span className="text-[11px] text-[var(--ink3)] flex items-center gap-1">
                  <Loader2 size={12} className="animate-spin" />
                  Calculating...
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div
                className="p-3 rounded-lg border"
                style={{
                  background: 'var(--sub)',
                  borderColor: 'var(--rule2)',
                }}
              >
                <div className="text-[11px] text-[var(--ink3)] uppercase font-semibold">
                  Matching Bills
                </div>
                <div
                  className="text-xl font-bold text-red-400 mt-0.5"
                  style={{ fontFamily: MONO }}
                >
                  {preview ? `${preview.count} bills` : '—'}
                </div>
              </div>

              <div
                className="p-3 rounded-lg border"
                style={{
                  background: 'var(--sub)',
                  borderColor: 'var(--rule2)',
                }}
              >
                <div className="text-[11px] text-[var(--ink3)] uppercase font-semibold">
                  Total Value
                </div>
                <div
                  className="text-xl font-bold text-[var(--ink)] mt-0.5"
                  style={{ fontFamily: MONO }}
                >
                  {preview ? inr(preview.totalAmount) : '—'}
                </div>
              </div>
            </div>

            {preview && preview.count > 0 && preview.oldestDate && (
              <div className="mt-2.5 text-[11px] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                <span>Span: </span>
                <span className="text-[var(--ink2)] font-semibold">
                  {new Date(preview.oldestDate).toLocaleDateString('en-IN', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                  })}
                </span>
                {preview.newestDate && (
                  <>
                    <span> → </span>
                    <span className="text-[var(--ink2)] font-semibold">
                      {new Date(preview.newestDate).toLocaleDateString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </span>
                  </>
                )}
              </div>
            )}

            {preview && preview.count === 0 && !loadingPreview && (
              <div className="mt-2 text-xs text-amber-400 font-medium">
                No recorded bills meet this criteria.
              </div>
            )}
          </div>

          {/* Confirmation Checkbox / Safety Prompt */}
          {mode === 'all' ? (
            <div className="space-y-1.5">
              <label htmlFor={confirmInputId} className="block text-xs font-semibold text-[var(--ink2)]">
                Type <span className="font-bold text-red-400">DELETE</span> to confirm:
              </label>
              <input
                id={confirmInputId}
                type="text"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="Type DELETE here"
                className="w-full px-3 py-2 text-xs rounded-lg border focus:outline-none font-bold"
                style={{
                  background: 'var(--sub)',
                  borderColor: confirmText === 'DELETE' ? 'var(--ok-line)' : 'var(--border2)',
                  color: 'var(--ink)',
                  fontFamily: MONO,
                }}
              />
            </div>
          ) : (
            <label className="flex items-start gap-2.5 p-3 rounded-xl border bg-amber-500/5 border-amber-500/20 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
                className="mt-0.5 rounded border-amber-500 text-amber-500 focus:ring-0 cursor-pointer"
              />
              <span className="text-xs text-[var(--ink2)] leading-relaxed">
                I understand that this action is irreversible and will permanently delete{' '}
                <strong className="text-red-400 font-bold">
                  {preview ? `${preview.count} bill records` : 'the matching bills'}
                </strong>{' '}
                from the local database.
              </span>
            </label>
          )}
        </div>

        {/* Modal Footer */}
        <div
          className="px-6 py-4 flex items-center justify-end gap-3 shrink-0"
          style={{
            background: 'var(--sub)',
            borderTop: '1px solid var(--rule2)',
          }}
        >
          <button
            type="button"
            onClick={onClose}
            disabled={isDeleting}
            className="px-4 py-2 rounded-xl text-xs font-semibold border text-[var(--ink2)] hover:text-[var(--ink)] hover:bg-[var(--panel)] transition-colors cursor-pointer"
            style={{ borderColor: 'var(--border2)' }}
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={handleExecuteDelete}
            disabled={!isConfirmValid || isDeleting || (preview !== null && preview.count === 0)}
            className="px-5 py-2 rounded-xl text-xs font-bold text-white transition-all flex items-center gap-1.5 shadow-md cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed bg-red-600 hover:bg-red-700 active:scale-98"
          >
            {isDeleting ? (
              <>
                <Loader2 size={13} className="animate-spin" />
                <span>Deleting Sales Records...</span>
              </>
            ) : (
              <>
                <Trash2 size={13} />
                <span>
                  {mode === 'all'
                    ? 'Purge All Sales Records'
                    : `Delete ${preview?.count ? `(${preview.count})` : ''} Bills`}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
