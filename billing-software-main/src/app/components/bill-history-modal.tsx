import { useState, useEffect, useMemo, useCallback } from 'react';
import { X, Search, Eye, Copy, Printer, RefreshCw, Trash2, Calendar } from 'lucide-react';
import type { SavedBill } from './cashier-billing-advanced';
import { useAuth } from '../contexts/auth-context';
import { DeleteSalesHistoryModal } from './delete-sales-history-modal';
import { MONO, NUM, EYEBROW, inr } from '../lib/design-system';
import { sendWhatsAppReceipt } from '../utils/whatsapp';
import { toast } from 'sonner';
import { api } from '../utils/api';
import { printReceipt, getPrinterConfig } from '../utils/printer';
import {
  toLocalDateInputValue,
  toLocalMonthInputValue,
  parseDateInputToMs,
  parseBillTimestamp,
} from './analytics-dashboard';

interface BillHistoryModalProps {
  billHistory: SavedBill[];
  onViewBill: (bill: SavedBill) => void;
  onDuplicateBill?: (bill: SavedBill) => void;
  onPrintBill?: (bill: SavedBill) => void;
  onClose: () => void;
  darkMode?: boolean;
}

type DateFilterOption = 'all' | 'today' | 'yesterday' | 'date' | 'month' | '7d' | '30d' | 'custom';
type PaymentFilterOption = 'all' | 'cash' | 'upi' | 'card' | 'ledger';

export function BillHistoryModal({
  billHistory: initialBills,
  onViewBill,
  onDuplicateBill,
  onPrintBill,
  onClose,
}: BillHistoryModalProps) {
  const { isOwner } = useAuth();
  const [bills, setBills] = useState<SavedBill[]>(initialBills || []);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFilter, setDateFilter] = useState<DateFilterOption>('all');
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilterOption>('all');
  const [selectedDate, setSelectedDate] = useState(() => toLocalDateInputValue());
  const [selectedMonth, setSelectedMonth] = useState(() => toLocalMonthInputValue());
  const [startDate, setStartDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 7);
    return toLocalDateInputValue(d);
  });
  const [endDate, setEndDate] = useState(() => toLocalDateInputValue());
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [showDeleteHistoryModal, setShowDeleteHistoryModal] = useState(false);
  const [deletingBillNumber, setDeletingBillNumber] = useState<string | null>(null);

  // Sync initial bills if passed from parent
  useEffect(() => {
    if (initialBills && initialBills.length > 0) {
      setBills(initialBills);
    }
  }, [initialBills]);

  // Fetch the latest bills from the server
  const fetchLatestBills = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const serverBills = await api.get<any[]>('/bills');
      if (serverBills && Array.isArray(serverBills)) {
        const mapped: SavedBill[] = serverBills.map(b => ({
          billNumber: b.bill_number,
          date: b.date,
          items: b.items || [],
          total: b.total,
          subtotal: b.subtotal,
          gstAmount: b.gst_amount,
          cgst: b.cgst,
          sgst: b.sgst,
          gstRate: b.gst_rate,
          gstEnabled: b.gst_enabled,
          cashierName: b.cashier_name || 'Cashier',
          shopDetails: b.shop_details || { name: '', address: '', phone: '', email: '', gstin: '' },
          customerName: b.customer_name || undefined,
          customerPhone: b.customer_phone || undefined,
          paymentMode: b.payment_mode,
          amountReceived: b.amount_received || undefined,
          changeAmount: b.change_amount || undefined,
          roundedTotal: b.total,
          roundingAdjustment: b.rounding_adjustment || 0,
          couponCode: b.coupon_code || undefined,
          couponDiscount: b.coupon_discount ? Number(b.coupon_discount) : undefined,
          loyaltyDiscount: b.points_redeemed ? Number(b.points_redeemed) * Number(localStorage.getItem('pointValue') || '1') : undefined,
          generatedBy: b.cashier_id
        }));
        setBills(mapped);
      }
    } catch (e: any) {
      console.warn('Could not refresh bills list:', e);
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  // Fetch on mount to ensure fresh past & present bills
  useEffect(() => {
    fetchLatestBills();
  }, [fetchLatestBills]);

  // Date filtering logic
  const now = useMemo(() => new Date(), []);
  const todayStart = useMemo(() => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    return d.getTime();
  }, [now]);
  const todayEnd = useMemo(() => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    return d.getTime();
  }, [now]);
  const yesterdayStart = useMemo(() => todayStart - 86400000, [todayStart]);
  const yesterdayEnd = useMemo(() => todayStart - 1, [todayStart]);
  const sevenDaysAgo = useMemo(() => todayStart - 7 * 86400000, [todayStart]);
  const thirtyDaysAgo = useMemo(() => todayStart - 30 * 86400000, [todayStart]);

  const filteredBills = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return bills.filter((bill) => {
      // Search text match
      const matchesSearch = !q ||
        bill.billNumber.toLowerCase().includes(q) ||
        (bill.customerPhone && bill.customerPhone.includes(q)) ||
        (bill.customerName && bill.customerName.toLowerCase().includes(q)) ||
        (bill.items && bill.items.some(i => i.name.toLowerCase().includes(q)));

      if (!matchesSearch) return false;

      // Payment filter
      if (paymentFilter !== 'all') {
        const mode = (bill.paymentMode || 'cash').toLowerCase();
        if (mode !== paymentFilter) return false;
      }

      // Date filter
      if (dateFilter !== 'all') {
        const billTime = parseBillTimestamp(bill.date);
        if (isNaN(billTime)) return false;

        if (dateFilter === 'today') {
          if (billTime < todayStart || billTime > todayEnd) return false;
        } else if (dateFilter === 'yesterday') {
          if (billTime < yesterdayStart || billTime > yesterdayEnd) return false;
        } else if (dateFilter === 'date') {
          const dateVal = selectedDate || toLocalDateInputValue();
          const sMs = parseDateInputToMs(dateVal, false);
          const eMs = parseDateInputToMs(dateVal, true);
          if (billTime < sMs || billTime > eMs) return false;
        } else if (dateFilter === 'month') {
          const monthVal = selectedMonth || toLocalMonthInputValue();
          const parts = monthVal.split('-').map(Number);
          const y = !isNaN(parts[0]) && parts[0] > 1970 ? parts[0] : now.getFullYear();
          const m = !isNaN(parts[1]) && parts[1] >= 1 && parts[1] <= 12 ? parts[1] : now.getMonth() + 1;
          const mStart = new Date(y, m - 1, 1, 0, 0, 0, 0).getTime();
          const lastDay = new Date(y, m, 0).getDate();
          const mEnd = new Date(y, m - 1, lastDay, 23, 59, 59, 999).getTime();
          if (billTime < mStart || billTime > mEnd) return false;
        } else if (dateFilter === '7d') {
          if (billTime < sevenDaysAgo) return false;
        } else if (dateFilter === '30d') {
          if (billTime < thirtyDaysAgo) return false;
        } else if (dateFilter === 'custom') {
          const todayStr = toLocalDateInputValue();
          const startStr = startDate || endDate || todayStr;
          const endStr = endDate || startDate || todayStr;
          let sMs = parseDateInputToMs(startStr, false);
          let eMs = parseDateInputToMs(endStr, true);
          if (isNaN(sMs) && isNaN(eMs)) {
            sMs = todayStart;
            eMs = todayEnd;
          } else if (isNaN(sMs)) {
            sMs = eMs - 7 * 86400000;
          } else if (isNaN(eMs)) {
            eMs = sMs + 86400000 - 1;
          }
          const minMs = Math.min(sMs, eMs);
          const maxMs = Math.max(sMs, eMs);
          if (billTime < minMs || billTime > maxMs) return false;
        }
      }

      return true;
    });
  }, [bills, searchQuery, dateFilter, paymentFilter, todayStart, todayEnd, yesterdayStart, yesterdayEnd, sevenDaysAgo, thirtyDaysAgo, selectedDate, selectedMonth, startDate, endDate, now]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIndex(prev => Math.min(prev + 1, Math.max(0, filteredBills.length - 1)));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIndex(prev => Math.max(prev - 1, 0));
      } else if (e.key === 'Enter') {
        if (filteredBills[selectedIndex]) {
          e.preventDefault();
          e.stopPropagation();
          onViewBill(filteredBills[selectedIndex]);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, filteredBills, selectedIndex, onViewBill]);

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  };

  const totalRevenue = useMemo(() => {
    return filteredBills.reduce((sum, b) => sum + (Number(b.total) || 0), 0);
  }, [filteredBills]);

  const todayCount = useMemo(() => {
    return bills.filter(b => new Date(b.date).getTime() >= todayStart).length;
  }, [bills, todayStart]);

  const pastCount = useMemo(() => {
    return bills.filter(b => new Date(b.date).getTime() < todayStart).length;
  }, [bills, todayStart]);

  const handleShareWhatsApp = async (bill: SavedBill) => {
    let phone = bill.customerPhone;
    if (!phone) {
      phone = window.prompt('Enter customer WhatsApp mobile number (10 digits):', '') || '';
      if (!phone.trim()) return;
    }
    try {
      await sendWhatsAppReceipt({
        shopDetails: bill.shopDetails,
        billNumber: bill.billNumber,
        items: (bill.items || []).map(i => ({
          name: i.name,
          quantity: i.quantity,
          price: i.price,
          uom: i.uom,
        })),
        total: bill.total,
        subtotal: bill.subtotal,
        gstAmount: bill.gstAmount ?? (bill as any).tax,
        customerName: bill.customerName,
        customerPhone: phone,
        cashierName: bill.cashierName,
        paymentMode: bill.paymentMode,
        changeAmount: bill.changeAmount ?? (bill as any).change,
        dateTime: bill.date,
      });
    } catch (err: any) {
      toast.error(err.message || 'Could not send WhatsApp receipt');
    }
  };

  const handlePrintClick = (bill: SavedBill) => {
    if (onPrintBill) {
      onPrintBill(bill);
    } else {
      onViewBill(bill);
      setTimeout(async () => {
        const config = getPrinterConfig();
        if ((window as any).nexusflowDesktop?.printReceipt && config.silentPrint) {
          toast.info(`Printing Bill #${bill.billNumber} to ${config.printerName || 'POS80'}…`);
          await printReceipt({ silentOverride: true });
        } else {
          window.print();
        }
      }, 300);
    }
  };

  const handleDeleteSingleBill = async (bill: SavedBill) => {
    if (!window.confirm(`Are you sure you want to permanently delete Bill #${bill.billNumber}?`)) {
      return;
    }

    setDeletingBillNumber(bill.billNumber);
    try {
      await api.delete(`/bills/${bill.billNumber}`);
      setBills((prev) => prev.filter((b) => b.billNumber !== bill.billNumber));
      toast.success(`Bill #${bill.billNumber} deleted successfully.`);
    } catch (err: any) {
      toast.error(err.message || 'Could not delete bill');
    } finally {
      setDeletingBillNumber(null);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 font-sans">
      <div
        className="rounded-xl max-w-4xl w-full max-h-[90vh] overflow-hidden flex flex-col shadow-2xl"
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--border)',
          color: 'var(--ink)',
        }}
      >
        {/* Header */}
        <div
          className="flex justify-between items-center px-5 py-3.5 shrink-0"
          style={{ borderBottom: '1px solid var(--rule2)' }}
        >
          <div>
            <div style={EYEBROW}>Sales & Invoices Audit</div>
            <div className="flex items-center gap-2.5 mt-0.5">
              <h2 className="text-base font-bold text-[var(--ink)]">All Bills (Present & Past)</h2>
              <span
                style={{
                  fontFamily: MONO,
                  fontSize: 11,
                  fontWeight: 600,
                  padding: '1px 7px',
                  borderRadius: 4,
                  background: 'var(--rule)',
                  color: 'var(--ink2)',
                }}
              >
                {bills.length} total
              </span>
              <span
                style={{
                  fontFamily: MONO,
                  fontSize: 10,
                  fontWeight: 600,
                  padding: '1px 6px',
                  borderRadius: 4,
                  background: 'var(--ok-soft)',
                  color: 'var(--ok)',
                  border: '1px solid var(--ok-line)',
                }}
              >
                {todayCount} today
              </span>
              {pastCount > 0 && (
                <span
                  style={{
                    fontFamily: MONO,
                    fontSize: 10,
                    fontWeight: 600,
                    padding: '1px 6px',
                    borderRadius: 4,
                    background: 'var(--sub)',
                    color: 'var(--ink3)',
                    border: '1px solid var(--border2)',
                  }}
                >
                  {pastCount} past
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {isOwner?.() && (
              <button
                type="button"
                onClick={() => setShowDeleteHistoryModal(true)}
                className="h-8 px-2.5 rounded-md flex items-center gap-1.5 cursor-pointer transition-colors text-xs font-semibold bg-red-500/15 border border-red-500/30 text-red-400 hover:bg-red-500/25"
                title="Delete sales records by days or months (Owner Only)"
              >
                <Trash2 size={13} />
                <span className="hidden sm:inline">Delete History</span>
              </button>
            )}
            <button
              type="button"
              onClick={fetchLatestBills}
              disabled={isRefreshing}
              className="h-8 px-2.5 rounded-md flex items-center gap-1.5 cursor-pointer transition-colors text-xs font-semibold"
              style={{
                background: 'var(--sub)',
                border: '1px solid var(--border2)',
                color: 'var(--ink2)',
              }}
              title="Refresh bills list from database"
            >
              <RefreshCw size={13} className={isRefreshing ? 'animate-spin' : ''} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-md flex items-center justify-center cursor-pointer transition-colors"
              style={{
                background: 'var(--sub)',
                border: '1px solid var(--border2)',
                color: 'var(--ink3)',
              }}
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Filter Toolbar */}
        <div
          className="px-5 py-3 shrink-0 flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between"
          style={{ background: 'var(--sub)', borderBottom: '1px solid var(--rule2)' }}
        >
          {/* Search Input */}
          <div className="relative flex-1">
            <Search
              className="absolute left-3 top-1/2 -translate-y-1/2"
              size={15}
              style={{ color: 'var(--ink3)' }}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by bill number, customer name, phone, item..."
              className="w-full pl-9 pr-4 text-xs rounded-md focus:outline-none"
              style={{
                height: 36,
                background: 'var(--panel)',
                border: '1px solid var(--border2)',
                color: 'var(--ink)',
                fontFamily: MONO,
              }}
            />
          </div>

          {/* Time & Payment Mode Filters */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* Time Filter Pills */}
            <div className="flex items-center p-0.5 rounded-md border" style={{ background: 'var(--panel)', borderColor: 'var(--border2)' }}>
              {[
                { id: 'all', label: 'All' },
                { id: 'today', label: 'Today' },
                { id: 'yesterday', label: 'Yesterday' },
                { id: 'date', label: 'Specific Date' },
                { id: 'month', label: 'Month' },
                { id: '7d', label: '7 Days' },
                { id: 'custom', label: 'Custom' },
              ].map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDateFilter(opt.id as DateFilterOption)}
                  className="px-2.5 py-1 text-[11px] font-semibold rounded cursor-pointer transition-colors border-0"
                  style={{
                    background: dateFilter === opt.id ? 'var(--accent)' : 'transparent',
                    color: dateFilter === opt.id ? 'var(--panel)' : 'var(--ink3)',
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Payment Mode Selector */}
            <select
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value as PaymentFilterOption)}
              className="text-[11px] font-semibold px-2 rounded-md border h-8 cursor-pointer focus:outline-none"
              style={{
                background: 'var(--panel)',
                borderColor: 'var(--border2)',
                color: 'var(--ink2)',
              }}
            >
              <option value="all">All Modes</option>
              <option value="cash">Cash Only</option>
              <option value="upi">UPI Only</option>
              <option value="card">Card Only</option>
              <option value="ledger">Khata / Credit</option>
            </select>
          </div>
        </div>

        {/* Specific Date Row */}
        {dateFilter === 'date' && (
          <div className="px-5 py-2 border-b flex items-center gap-2 flex-wrap text-xs shrink-0" style={{ background: 'var(--sub)', borderColor: 'var(--border2)' }}>
            <Calendar className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span className="font-semibold text-[var(--ink3)]">Select Date:</span>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              onClick={(e) => { try { (e.target as any).showPicker?.(); } catch {} }}
              className="px-2 py-0.5 rounded text-xs border font-medium cursor-pointer"
              style={{ background: 'var(--panel)', borderColor: 'var(--border2)', color: 'var(--ink)' }}
            />
            <span className="text-[11px] text-[var(--ink3)]">
              Showing sales for {new Date(parseDateInputToMs(selectedDate, false) || todayStart).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}
            </span>
          </div>
        )}

        {/* Month Row */}
        {dateFilter === 'month' && (
          <div className="px-5 py-2 border-b flex items-center gap-2 flex-wrap text-xs shrink-0" style={{ background: 'var(--sub)', borderColor: 'var(--border2)' }}>
            <Calendar className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span className="font-semibold text-[var(--ink3)]">Select Month:</span>
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              onClick={(e) => { try { (e.target as any).showPicker?.(); } catch {} }}
              className="px-2 py-0.5 rounded text-xs border font-medium cursor-pointer"
              style={{ background: 'var(--panel)', borderColor: 'var(--border2)', color: 'var(--ink)' }}
            />
            <span className="text-[11px] text-[var(--ink3)]">
              Showing all bills for {selectedMonth}
            </span>
          </div>
        )}

        {/* Custom Date Range Row */}
        {dateFilter === 'custom' && (
          <div className="px-5 py-2 border-b flex items-center gap-2.5 flex-wrap text-xs shrink-0" style={{ background: 'var(--sub)', borderColor: 'var(--border2)' }}>
            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-[var(--ink3)]">From:</span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                onClick={(e) => { try { (e.target as any).showPicker?.(); } catch {} }}
                className="px-2 py-0.5 rounded text-xs border font-medium cursor-pointer"
                style={{ background: 'var(--panel)', borderColor: 'var(--border2)', color: 'var(--ink)' }}
              />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-[var(--ink3)]">To:</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                onClick={(e) => { try { (e.target as any).showPicker?.(); } catch {} }}
                className="px-2 py-0.5 rounded text-xs border font-medium cursor-pointer"
                style={{ background: 'var(--panel)', borderColor: 'var(--border2)', color: 'var(--ink)' }}
              />
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  const today = toLocalDateInputValue();
                  setStartDate(today);
                  setEndDate(today);
                }}
                className="px-2 py-0.5 text-[11px] rounded border font-medium cursor-pointer"
                style={{ background: 'var(--panel)', borderColor: 'var(--border2)', color: 'var(--ink2)' }}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => {
                  const d = new Date();
                  d.setDate(d.getDate() - 1);
                  const yest = toLocalDateInputValue(d);
                  setStartDate(yest);
                  setEndDate(yest);
                }}
                className="px-2 py-0.5 text-[11px] rounded border font-medium cursor-pointer"
                style={{ background: 'var(--panel)', borderColor: 'var(--border2)', color: 'var(--ink2)' }}
              >
                Yesterday
              </button>
              <button
                type="button"
                onClick={() => {
                  const d = new Date();
                  d.setDate(d.getDate() - 7);
                  setStartDate(toLocalDateInputValue(d));
                  setEndDate(toLocalDateInputValue());
                }}
                className="px-2 py-0.5 text-[11px] rounded border font-medium cursor-pointer"
                style={{ background: 'var(--panel)', borderColor: 'var(--border2)', color: 'var(--ink2)' }}
              >
                Last 7D
              </button>
              <button
                type="button"
                onClick={() => {
                  const now = new Date();
                  const start = new Date(now.getFullYear(), now.getMonth(), 1);
                  setStartDate(toLocalDateInputValue(start));
                  setEndDate(toLocalDateInputValue(now));
                }}
                className="px-2 py-0.5 text-[11px] rounded border font-medium cursor-pointer"
                style={{ background: 'var(--panel)', borderColor: 'var(--border2)', color: 'var(--ink2)' }}
              >
                This Month
              </button>
            </div>
          </div>
        )}

        {/* Bill List */}
        <div className="flex-1 overflow-y-auto p-5 space-y-2.5 min-h-0">
          {filteredBills.length === 0 ? (
            <div
              className="text-center py-14 rounded-lg"
              style={{ border: '1px dashed var(--border2)', color: 'var(--ink3)' }}
            >
              <p style={{ fontFamily: MONO, fontSize: 13, fontWeight: 600 }}>
                {bills.length === 0
                  ? 'No bills recorded in the database yet'
                  : 'No bills match your current search/filter'}
              </p>
              <p style={{ fontSize: 11.5, color: 'var(--ink4)', marginTop: 4 }}>
                Try clearing search terms or switching the date filter to &quot;All&quot;.
              </p>
            </div>
          ) : (
            filteredBills.map((bill, index) => {
              const totalUnits = (bill.items || []).reduce((sum, item) => sum + (Number(item.quantity) || 1), 0);
              const isSelected = selectedIndex === index;
              const isToday = new Date(bill.date).getTime() >= todayStart;

              return (
                <div
                  key={bill.billNumber}
                  tabIndex={0}
                  onClick={() => {
                    setSelectedIndex(index);
                    onViewBill(bill);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onViewBill(bill);
                    }
                  }}
                  className={`rounded-lg p-3.5 transition-colors flex flex-col gap-2.5 cursor-pointer focus-visible:ring-2 focus-visible:ring-[var(--primary)] ${
                    isSelected ? 'ring-1 ring-[var(--primary)] border-[var(--primary)]' : ''
                  }`}
                  style={{
                    background: isSelected ? 'var(--surface-hover)' : 'var(--sub)',
                    border: isSelected ? '1px solid var(--primary)' : '1px solid var(--rule2)',
                  }}
                >
                  <div className="flex justify-between items-start">
                    <div>
                      <div className="flex items-center gap-2">
                        <span style={{ fontFamily: MONO, fontSize: 13, fontWeight: 700, color: 'var(--ink)' }}>
                          {bill.billNumber}
                        </span>
                        <span
                          style={{
                            fontFamily: MONO,
                            fontSize: 10,
                            fontWeight: 700,
                            textTransform: 'uppercase',
                            padding: '1px 5px',
                            borderRadius: 3,
                            background: bill.paymentMode === 'upi' ? 'var(--ok-soft)' : 'var(--rule)',
                            color: bill.paymentMode === 'upi' ? 'var(--ok)' : 'var(--ink2)',
                          }}
                        >
                          {bill.paymentMode || 'cash'}
                        </span>
                        {isToday ? (
                          <span
                            style={{
                              fontFamily: MONO,
                              fontSize: 9,
                              fontWeight: 700,
                              textTransform: 'uppercase',
                              padding: '1px 5px',
                              borderRadius: 3,
                              background: 'var(--ok-soft)',
                              color: 'var(--ok)',
                              border: '1px solid var(--ok-line)',
                            }}
                          >
                            TODAY
                          </span>
                        ) : (
                          <span
                            style={{
                              fontFamily: MONO,
                              fontSize: 9,
                              fontWeight: 600,
                              textTransform: 'uppercase',
                              padding: '1px 5px',
                              borderRadius: 3,
                              background: 'var(--sub)',
                              color: 'var(--ink4)',
                              border: '1px solid var(--border2)',
                            }}
                          >
                            PAST
                          </span>
                        )}
                      </div>
                      <div style={{ fontFamily: MONO, fontSize: 11, color: 'var(--ink3)', marginTop: 2 }}>
                        {formatDate(bill.date)} &middot; Cashier: {bill.cashierName || 'Cashier'}
                        {bill.customerName ? ` · ${bill.customerName}` : ''}
                        {bill.customerPhone ? ` (${bill.customerPhone})` : ''}
                      </div>
                    </div>
                    <div className="text-right">
                      <div style={{ ...NUM, fontSize: 16, fontWeight: 700, color: 'var(--accent)' }}>
                        {inr(bill.total)}
                      </div>
                      <div style={{ fontFamily: MONO, fontSize: 11, color: 'var(--ink3)', marginTop: 2 }}>
                        {bill.items?.length || 0} items &middot; {totalUnits} units
                      </div>
                    </div>
                  </div>

                  {/* Items snippet & Action buttons */}
                  <div
                    className="pt-2 flex items-center justify-between gap-3 text-xs"
                    style={{ borderTop: '1px solid var(--rule)' }}
                  >
                    <div className="truncate flex-1" style={{ color: 'var(--ink3)', fontSize: 11.5 }}>
                      {bill.items && bill.items.length > 0
                        ? bill.items.map(i => `${i.name} (${i.quantity})`).join(', ')
                        : 'No line items recorded'}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0" onClick={e => e.stopPropagation()}>
                      {/* WhatsApp Button */}
                      <button
                        type="button"
                        onClick={() => handleShareWhatsApp(bill)}
                        className="h-7 px-2.5 rounded text-[11px] font-semibold cursor-pointer shrink-0 flex items-center gap-1 transition-colors hover:brightness-110"
                        style={{
                          background: 'rgba(37, 211, 102, 0.12)',
                          border: '1px solid rgba(37, 211, 102, 0.35)',
                          color: '#25D366',
                        }}
                        title="Share bill on WhatsApp"
                      >
                        <span className="text-xs">💬</span>
                        <span className="hidden sm:inline">WhatsApp</span>
                      </button>

                      {/* View Bill Button */}
                      <button
                        type="button"
                        onClick={() => onViewBill(bill)}
                        className="h-7 px-2.5 rounded text-[11px] font-semibold cursor-pointer shrink-0 flex items-center gap-1 transition-colors"
                        style={{
                          background: 'var(--panel)',
                          border: '1px solid var(--border2)',
                          color: 'var(--ink2)',
                        }}
                        title="View full bill preview (Original)"
                      >
                        <Eye size={12} />
                        <span>View</span>
                      </button>

                      {/* Duplicate Bill Button */}
                      <button
                        type="button"
                        onClick={() => {
                          if (onDuplicateBill) onDuplicateBill(bill);
                          else onViewBill(bill);
                        }}
                        className="h-7 px-2.5 rounded text-[11px] font-semibold cursor-pointer shrink-0 flex items-center gap-1 transition-colors hover:brightness-110"
                        style={{
                          background: 'rgba(245, 158, 11, 0.12)',
                          border: '1px solid rgba(245, 158, 11, 0.35)',
                          color: '#d97706',
                        }}
                        title="View and print duplicate bill copy"
                      >
                        <Copy size={12} />
                        <span className="hidden sm:inline">Duplicate</span>
                      </button>

                      {/* Direct Print Button */}
                      <button
                        type="button"
                        onClick={() => handlePrintClick(bill)}
                        className="h-7 px-3 rounded text-[11px] font-bold cursor-pointer shrink-0 flex items-center gap-1.5 transition-colors shadow-sm"
                        style={{
                          background: 'var(--accent)',
                          border: '1px solid var(--accent)',
                          color: 'var(--panel)',
                        }}
                        title="View and print this bill immediately"
                      >
                        <Printer size={12} />
                        <span>Print</span>
                      </button>

                      {/* Owner Delete Single Bill Button */}
                      {isOwner?.() && (
                        <button
                          type="button"
                          onClick={() => handleDeleteSingleBill(bill)}
                          disabled={deletingBillNumber === bill.billNumber}
                          className="h-7 px-2 rounded text-[11px] font-semibold cursor-pointer shrink-0 flex items-center gap-1 transition-colors bg-red-500/15 border border-red-500/30 text-red-400 hover:bg-red-500/25"
                          title="Permanently delete this bill (Owner Only)"
                        >
                          <Trash2 size={12} />
                          <span className="hidden sm:inline">Delete</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Summary */}
        <div
          className="px-5 py-3 shrink-0 flex flex-wrap gap-4 justify-between items-center text-xs"
          style={{
            background: 'var(--sub)',
            borderTop: '1px solid var(--rule2)',
            fontFamily: MONO,
          }}
        >
          <div className="flex items-center gap-3">
            <span style={{ color: 'var(--ink3)' }}>
              Showing: <strong style={{ color: 'var(--ink)' }}>{filteredBills.length}</strong> of {bills.length} bills
            </span>
          </div>
          <div className="flex items-center gap-4">
            <span style={{ color: 'var(--ink3)' }}>
              Filtered Sales Total: <strong style={{ color: 'var(--accent)', fontSize: 13 }}>{inr(totalRevenue)}</strong>
            </span>
          </div>
        </div>
      </div>

      {/* Owner Sales History Deletion Modal */}
      <DeleteSalesHistoryModal
        isOpen={showDeleteHistoryModal}
        onClose={() => setShowDeleteHistoryModal(false)}
        onSuccess={() => fetchLatestBills()}
      />
    </div>
  );
}
