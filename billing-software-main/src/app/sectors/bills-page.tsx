import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Printer,
  Eye,
  Copy,
  RefreshCw,
  FileText,
  DollarSign,
  TrendingUp,
  Clock,
  Trash2,
  Calendar,
} from 'lucide-react';
import { toast } from 'sonner';
import { SectorPage, Panel, Pill, Button, SearchField, Th, Td, MONO, inr } from './sector-ui';
import { api } from '../utils/api';
import { useAuth } from '../contexts/auth-context';
import { useWebSocket } from '../hooks/useWebSocket';
import { useShopDetails } from '../lib/shop-details';
import { BillReceipt, BillItem } from '../components/bill-receipt-advanced';
import { DeleteSalesHistoryModal } from '../components/delete-sales-history-modal';
import { printReceipt, getPrinterConfig } from '../utils/printer';
import {
  toLocalDateInputValue,
  toLocalMonthInputValue,
  parseDateInputToMs,
  parseBillTimestamp,
} from '../components/analytics-dashboard';

export interface BillRecord {
  id: string;
  bill_number: string;
  date: string;
  items: BillItem[];
  subtotal: number;
  gst_amount: number;
  cgst: number;
  sgst: number;
  igst?: number;
  total: number;
  payment_mode: string;
  customer_name?: string;
  customer_phone?: string;
  customer_email?: string;
  customer_gstin?: string;
  cashier_id?: string;
  cashier_name?: string;
  shop_details?: any;
  gst_enabled?: boolean;
  gst_rate?: number;
  amount_received?: number;
  change_amount?: number;
  rounding_adjustment?: number;
  coupon_code?: string;
  coupon_discount?: number;
  points_redeemed?: number;
  pricing_tier?: string;
}

type DateQuickFilter = 'all' | 'today' | 'yesterday' | 'date' | 'week' | 'month' | '7d' | '30d' | 'custom';
type PaymentFilter = 'all' | 'cash' | 'upi' | 'card' | 'khata' | 'ledger';

export function BillsPage() {
  const shopDetails = useShopDetails();
  const { isOwner } = useAuth();
  const [bills, setBills] = useState<BillRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFilter, setDateFilter] = useState<DateQuickFilter>('all');
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>('all');
  const [selectedDate, setSelectedDate] = useState(() => toLocalDateInputValue());
  const [selectedMonth, setSelectedMonth] = useState(() => toLocalMonthInputValue());
  const [startDate, setStartDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 7);
    return toLocalDateInputValue(d);
  });
  const [endDate, setEndDate] = useState(() => toLocalDateInputValue());

  // Selected bill for viewing / printing
  const [selectedBill, setSelectedBill] = useState<BillRecord | null>(null);
  const [isDuplicateSelected, setIsDuplicateSelected] = useState(false);
  const [showDeleteHistoryModal, setShowDeleteHistoryModal] = useState(false);
  const [deletingBillId, setDeletingBillId] = useState<string | null>(null);

  const fetchBills = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      const data = await api.get<any[]>('/bills');
      if (Array.isArray(data)) {
        setBills(data);
        if (isManualRefresh) {
          toast.success(`Updated ${data.length} bills`);
        }
      }
    } catch (err: any) {
      console.error('Failed to load bills:', err);
      toast.error('Failed to load bills. Please check connection.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchBills();
  }, [fetchBills]);

  // Sync real-time deletions via WebSocket
  useWebSocket({
    BILL_DELETED: (data: any) => {
      setBills((prev) => prev.filter((b) => b.id !== data?.id && b.bill_number !== data?.bill_number));
    },
    BILLS_HISTORY_DELETED: () => {
      fetchBills();
    },
  });

  const handleDeleteSingleBill = async (bill: BillRecord) => {
    if (!window.confirm(`Are you sure you want to permanently delete Bill #${bill.bill_number}?`)) {
      return;
    }

    const targetId = bill.id || bill.bill_number;
    setDeletingBillId(targetId);
    try {
      await api.delete(`/bills/${targetId}`);
      setBills((prev) => prev.filter((b) => b.id !== bill.id && b.bill_number !== bill.bill_number));
      toast.success(`Bill #${bill.bill_number} deleted successfully.`);
    } catch (err: any) {
      toast.error(err.message || 'Could not delete bill');
    } finally {
      setDeletingBillId(null);
    }
  };

  // Handle direct print
  const handlePrintBill = (bill: BillRecord) => {
    setSelectedBill(bill);
    setTimeout(async () => {
      const config = getPrinterConfig();
      if ((window as any).nexusflowDesktop?.printReceipt && config.silentPrint) {
        toast.info(`Printing Bill #${bill.bill_number} to ${config.printerName || 'POS80'}…`);
        await printReceipt({ silentOverride: true });
      } else {
        window.print();
      }
    }, 350);
  };

  // Date ranges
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

  // Filtered bills
  const filteredBills = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();

    return bills.filter((bill) => {
      // 1. Search Query
      if (q) {
        const matchesQuery =
          (bill.bill_number && bill.bill_number.toLowerCase().includes(q)) ||
          (bill.customer_name && bill.customer_name.toLowerCase().includes(q)) ||
          (bill.customer_phone && bill.customer_phone.includes(q)) ||
          (bill.customer_email && bill.customer_email.toLowerCase().includes(q)) ||
          (bill.customer_gstin && bill.customer_gstin.toLowerCase().includes(q)) ||
          (bill.cashier_name && bill.cashier_name.toLowerCase().includes(q)) ||
          (bill.items && bill.items.some((i) => i.name.toLowerCase().includes(q)));

        if (!matchesQuery) return false;
      }

      // 2. Payment mode filter
      if (paymentFilter !== 'all') {
        const mode = (bill.payment_mode || '').toLowerCase();
        if (paymentFilter === 'khata' || paymentFilter === 'ledger') {
          if (mode !== 'khata' && mode !== 'ledger' && mode !== 'credit') return false;
        } else if (mode !== paymentFilter) {
          return false;
        }
      }

      // 3. Date Quick Filter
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
        } else if (dateFilter === 'week') {
          const dayOfWeek = now.getDay();
          const distToMon = (dayOfWeek + 6) % 7;
          const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - distToMon, 0, 0, 0, 0);
          const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6, 23, 59, 59, 999);
          if (billTime < monday.getTime() || billTime > sunday.getTime()) return false;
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

  // Aggregate stats
  const stats = useMemo(() => {
    const totalCount = bills.length;
    const totalRevenue = bills.reduce((acc, b) => acc + (Number(b.total) || 0), 0);

    const todayBills = bills.filter((b) => {
      const t = parseBillTimestamp(b.date);
      return !isNaN(t) && t >= todayStart && t <= todayEnd;
    });
    const todayCount = todayBills.length;
    const todayRevenue = todayBills.reduce((acc, b) => acc + (Number(b.total) || 0), 0);

    const filteredRevenue = filteredBills.reduce((acc, b) => acc + (Number(b.total) || 0), 0);
    const avgOrderValue = filteredBills.length > 0 ? filteredRevenue / filteredBills.length : 0;

    return {
      totalCount,
      totalRevenue,
      todayCount,
      todayRevenue,
      filteredRevenue,
      avgOrderValue,
    };
  }, [bills, filteredBills, todayStart, todayEnd]);

  // Format date readable
  const formatBillDate = (dateStr: string) => {
    try {
      const ms = parseBillTimestamp(dateStr);
      if (isNaN(ms)) return dateStr;
      const d = new Date(ms);
      const isToday = ms >= todayStart && ms <= todayEnd;
      const time = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
      if (isToday) {
        return `Today, ${time}`;
      }
      return `${d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}, ${time}`;
    } catch {
      return dateStr;
    }
  };

  const getPaymentBadge = (mode?: string) => {
    const m = (mode || 'cash').toLowerCase();
    switch (m) {
      case 'cash':
        return <Pill tone="neutral">Cash</Pill>;
      case 'upi':
        return <Pill tone="accent">UPI</Pill>;
      case 'card':
        return <Pill tone="ok">Card</Pill>;
      case 'khata':
      case 'ledger':
      case 'credit':
        return <Pill tone="danger">Khata</Pill>;
      default:
        return <Pill tone="neutral">{mode || 'Other'}</Pill>;
    }
  };

  return (
    <SectorPage
      eyebrow="SALES & INVOICES"
      title="All Bills (Present & Past)"
      meta={`Total recorded: ${bills.length} bills · ${inr(stats.totalRevenue)} gross revenue`}
      actions={
        <div className="flex items-center gap-2">
          {isOwner?.() && (
            <button
              type="button"
              onClick={() => setShowDeleteHistoryModal(true)}
              className="h-8 px-3 rounded-lg text-xs font-semibold bg-red-500/15 border border-red-500/30 text-red-400 hover:bg-red-500/25 transition-colors flex items-center gap-1.5 cursor-pointer"
              title="Delete sales records by days, months, or range (Owner Only)"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete History</span>
            </button>
          )}
          <Button
            variant="secondary"
            onClick={() => { fetchBills(true); }}
            disabled={refreshing}
          >
            <span className="flex items-center gap-1.5">
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </span>
          </Button>
        </div>
      }
    >
      {/* KPI Overview Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Panel pad className="!p-3.5">
          <div className="flex items-center justify-between text-[var(--text-muted)] text-[11px]" style={{ fontFamily: MONO }}>
            <span>TODAY'S BILLS</span>
            <Clock className="w-3.5 h-3.5 text-[var(--accent)]" />
          </div>
          <div className="text-[20px] font-bold mt-1 text-[var(--text-primary)]" style={{ fontFamily: MONO }}>
            {stats.todayCount}
          </div>
          <div className="text-[11.5px] text-[var(--accent)] font-medium mt-0.5" style={{ fontFamily: MONO }}>
            {inr(stats.todayRevenue)} today
          </div>
        </Panel>

        <Panel pad className="!p-3.5">
          <div className="flex items-center justify-between text-[var(--text-muted)] text-[11px]" style={{ fontFamily: MONO }}>
            <span>FILTERED REVENUE</span>
            <DollarSign className="w-3.5 h-3.5 text-emerald-500" />
          </div>
          <div className="text-[20px] font-bold mt-1 text-[var(--text-primary)]" style={{ fontFamily: MONO }}>
            {inr(stats.filteredRevenue)}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-0.5" style={{ fontFamily: MONO }}>
            Across {filteredBills.length} matched bills
          </div>
        </Panel>

        <Panel pad className="!p-3.5">
          <div className="flex items-center justify-between text-[var(--text-muted)] text-[11px]" style={{ fontFamily: MONO }}>
            <span>AVG BILL VALUE</span>
            <TrendingUp className="w-3.5 h-3.5 text-blue-500" />
          </div>
          <div className="text-[20px] font-bold mt-1 text-[var(--text-primary)]" style={{ fontFamily: MONO }}>
            {inr(stats.avgOrderValue)}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-0.5" style={{ fontFamily: MONO }}>
            Per transaction
          </div>
        </Panel>

        <Panel pad className="!p-3.5">
          <div className="flex items-center justify-between text-[var(--text-muted)] text-[11px]" style={{ fontFamily: MONO }}>
            <span>ALL-TIME BILLS</span>
            <FileText className="w-3.5 h-3.5 text-purple-500" />
          </div>
          <div className="text-[20px] font-bold mt-1 text-[var(--text-primary)]" style={{ fontFamily: MONO }}>
            {stats.totalCount}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-0.5" style={{ fontFamily: MONO }}>
            {inr(stats.totalRevenue)} total sales
          </div>
        </Panel>
      </div>

      {/* Filter and Search Bar */}
      <Panel pad className="!p-3 flex flex-col gap-3">
        <div className="flex items-center gap-3 flex-wrap justify-between">
          {/* Quick Date Filters */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] font-bold text-[var(--text-muted)] mr-1" style={{ fontFamily: MONO }}>
              TIME:
            </span>
            {[
              { id: 'all', label: 'All Bills' },
              { id: 'today', label: 'Today' },
              { id: 'yesterday', label: 'Yesterday' },
              { id: 'date', label: 'Specific Date' },
              { id: 'week', label: 'Week Sales' },
              { id: 'month', label: 'Total Month' },
              { id: '7d', label: 'Last 7 Days' },
              { id: '30d', label: 'Last 30 Days' },
              { id: 'custom', label: 'Custom Date' },
            ].map((opt) => (
              <button
                key={opt.id}
                onClick={() => setDateFilter(opt.id as DateQuickFilter)}
                className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer transition-colors ${
                  dateFilter === opt.id
                    ? 'bg-[var(--accent)] text-white'
                    : 'bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Payment Mode Filter */}
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold text-[var(--text-muted)]" style={{ fontFamily: MONO }}>
              MODE:
            </span>
            <select
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value as PaymentFilter)}
              className="bg-[var(--surface-hover)] border border-[var(--border)] rounded px-2.5 py-1 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            >
              <option value="all">All Payment Modes</option>
              <option value="cash">Cash Only</option>
              <option value="upi">UPI Only</option>
              <option value="card">Card Only</option>
              <option value="khata">Khata / Credit Only</option>
            </select>
          </div>
        </div>

        {/* Specific Date Row */}
        {dateFilter === 'date' && (
          <div className="flex items-center gap-2.5 pt-2 border-t border-[var(--rule2)] flex-wrap">
            <Calendar className="w-4 h-4 text-[var(--accent)]" />
            <span className="text-xs font-bold text-[var(--text-muted)]">Select Date:</span>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              onClick={(e) => { try { (e.target as any).showPicker?.(); } catch {} }}
              className="bg-[var(--surface-hover)] border border-[var(--border)] rounded px-2.5 py-1 text-xs text-[var(--text-primary)] font-bold cursor-pointer"
            />
            <span className="text-xs text-[var(--text-muted)] font-medium">
              Showing sales for {new Date(parseDateInputToMs(selectedDate, false) || todayStart).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}
            </span>
          </div>
        )}

        {/* Total Month Row */}
        {dateFilter === 'month' && (
          <div className="flex items-center gap-2.5 pt-2 border-t border-[var(--rule2)] flex-wrap">
            <Calendar className="w-4 h-4 text-[var(--accent)]" />
            <span className="text-xs font-bold text-[var(--text-muted)]">Select Month:</span>
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              onClick={(e) => { try { (e.target as any).showPicker?.(); } catch {} }}
              className="bg-[var(--surface-hover)] border border-[var(--border)] rounded px-2.5 py-1 text-xs text-[var(--text-primary)] font-bold cursor-pointer"
            />
            <span className="text-xs text-[var(--text-muted)] font-medium">
              Showing all bills for month: {selectedMonth}
            </span>
          </div>
        )}

        {/* Custom Date Range Row */}
        {dateFilter === 'custom' && (
          <div className="flex items-center gap-3 pt-2 border-t border-[var(--rule2)] flex-wrap">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-[var(--text-muted)]">From:</span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                onClick={(e) => { try { (e.target as any).showPicker?.(); } catch {} }}
                className="bg-[var(--surface-hover)] border border-[var(--border)] rounded px-2.5 py-1 text-xs text-[var(--text-primary)] font-bold cursor-pointer"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-[var(--text-muted)]">To:</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                onClick={(e) => { try { (e.target as any).showPicker?.(); } catch {} }}
                className="bg-[var(--surface-hover)] border border-[var(--border)] rounded px-2.5 py-1 text-xs text-[var(--text-primary)] font-bold cursor-pointer"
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
                className="px-2 py-1 text-[11px] rounded bg-[var(--surface-hover)] hover:bg-[var(--border)] text-[var(--text-primary)] border border-[var(--border)] font-medium cursor-pointer"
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
                className="px-2 py-1 text-[11px] rounded bg-[var(--surface-hover)] hover:bg-[var(--border)] text-[var(--text-primary)] border border-[var(--border)] font-medium cursor-pointer"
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
                className="px-2 py-1 text-[11px] rounded bg-[var(--surface-hover)] hover:bg-[var(--border)] text-[var(--text-primary)] border border-[var(--border)] font-medium cursor-pointer"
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
                className="px-2 py-1 text-[11px] rounded bg-[var(--surface-hover)] hover:bg-[var(--border)] text-[var(--text-primary)] border border-[var(--border)] font-medium cursor-pointer"
              >
                This Month
              </button>
            </div>
            {(startDate || endDate) && (
              <button
                type="button"
                onClick={() => {
                  const today = toLocalDateInputValue();
                  setStartDate(today);
                  setEndDate(today);
                }}
                className="text-xs text-red-400 hover:underline cursor-pointer ml-auto"
              >
                Reset
              </button>
            )}
          </div>
        )}

        {/* Search Bar */}
        <div className="flex items-center gap-3 pt-2 border-t border-[var(--rule2)]">
          <div className="flex-1">
            <SearchField
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Search by Bill #, Customer Name, Phone Number, Item Name, Cashier..."
            />
          </div>
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              Clear Search
            </button>
          )}
        </div>
      </Panel>

      {/* Bills Table Panel */}
      <Panel
        label={`INVOICE RECORDS (${filteredBills.length})`}
        right={
          <span className="text-xs text-[var(--text-muted)]" style={{ fontFamily: MONO }}>
            Showing {filteredBills.length} of {bills.length}
          </span>
        }
        pad={false}
      >
        {loading ? (
          <div className="p-12 text-center text-[var(--text-muted)] flex flex-col items-center gap-2">
            <RefreshCw className="w-5 h-5 animate-spin text-[var(--accent)]" />
            <p className="text-sm">Loading bills history...</p>
          </div>
        ) : filteredBills.length === 0 ? (
          <div className="p-12 text-center text-[var(--text-muted)] flex flex-col items-center gap-3">
            <FileText className="w-10 h-10 opacity-30" />
            <p className="text-sm font-medium">No bills match the selected filters</p>
            <Button
              variant="secondary"
              onClick={() => {
                setSearchQuery('');
                setDateFilter('all');
                setPaymentFilter('all');
                setStartDate('');
                setEndDate('');
              }}
            >
              Reset Filters
            </Button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[var(--rule2)] bg-[var(--surface-hover)]">
                  <Th>BILL / INVOICE #</Th>
                  <Th>DATE & TIME</Th>
                  <Th>CUSTOMER</Th>
                  <Th>ITEMS</Th>
                  <Th>PAYMENT</Th>
                  <Th>CASHIER</Th>
                  <Th align="right">TOTAL (₹)</Th>
                  <Th align="center">ACTIONS</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rule2)]">
                {filteredBills.map((bill) => {
                  const itemCount = (bill.items || []).reduce((sum, item) => sum + (Number(item.quantity) || 1), 0);
                  const itemsPreview = (bill.items || [])
                    .slice(0, 2)
                    .map((i) => i.name)
                    .join(', ');
                  const extraItems = (bill.items || []).length > 2 ? ` +${bill.items.length - 2} more` : '';

                  return (
                    <tr
                      key={bill.id || bill.bill_number}
                      className="hover:bg-[var(--surface-hover)] transition-colors group"
                    >
                      <Td mono className="font-bold text-[var(--accent)]">
                        {bill.bill_number}
                      </Td>
                      <Td mono className="text-[var(--text-muted)]">
                        {formatBillDate(bill.date)}
                      </Td>
                      <Td>
                        {bill.customer_name ? (
                          <div>
                            <div className="font-semibold text-[var(--text-primary)]">
                              {bill.customer_name}
                            </div>
                            {bill.customer_phone && (
                              <div className="text-[11px] text-[var(--text-muted)]" style={{ fontFamily: MONO }}>
                                {bill.customer_phone}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-[var(--text-muted)] italic">Walk-in</span>
                        )}
                      </Td>
                      <Td>
                        <div className="max-w-[200px] truncate" title={bill.items?.map((i) => `${i.name} (x${i.quantity})`).join(', ')}>
                          <span className="font-semibold text-[var(--text-primary)]" style={{ fontFamily: MONO }}>
                            {itemCount} {itemCount === 1 ? 'item' : 'items'}
                          </span>
                          {itemsPreview && (
                            <span className="text-[11px] text-[var(--text-muted)] block truncate">
                              {itemsPreview}
                              {extraItems}
                            </span>
                          )}
                        </div>
                      </Td>
                      <Td>{getPaymentBadge(bill.payment_mode)}</Td>
                      <Td className="text-[var(--text-muted)]">
                        {bill.cashier_name || 'Cashier'}
                      </Td>
                      <Td mono align="right" className="font-bold text-[13px] text-[var(--text-primary)]">
                        {inr(bill.total, true)}
                      </Td>
                      <Td align="center">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            onClick={() => {
                              setSelectedBill(bill);
                              setIsDuplicateSelected(false);
                            }}
                            className="p-1.5 rounded hover:bg-[var(--surface-active)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors flex items-center gap-1 text-xs"
                            title="View Full Bill Details (Original)"
                          >
                            <Eye className="w-3.5 h-3.5 text-blue-400" />
                            <span className="hidden sm:inline">View</span>
                          </button>
                          <button
                            onClick={() => {
                              setSelectedBill(bill);
                              setIsDuplicateSelected(true);
                            }}
                            className="p-1.5 rounded hover:bg-amber-500/10 text-amber-500 hover:text-amber-400 transition-colors flex items-center gap-1 text-xs font-semibold"
                            title="View & Print Duplicate Bill"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Duplicate</span>
                          </button>
                          <button
                            onClick={() => handlePrintBill(bill)}
                            className="p-1.5 rounded hover:bg-[var(--surface-active)] text-[var(--text-muted)] hover:text-[var(--accent)] transition-colors flex items-center gap-1 text-xs font-medium"
                            title="Print Bill Receipt / Invoice"
                          >
                            <Printer className="w-3.5 h-3.5 text-emerald-400" />
                            <span className="hidden sm:inline">Print</span>
                          </button>
                          {isOwner?.() && (
                            <button
                              type="button"
                              onClick={() => handleDeleteSingleBill(bill)}
                              disabled={deletingBillId === (bill.id || bill.bill_number)}
                              className="p-1.5 rounded hover:bg-red-500/15 text-red-400 hover:text-red-300 transition-colors flex items-center gap-1 text-xs font-medium cursor-pointer"
                              title="Delete this bill (Owner Only)"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span className="hidden lg:inline">Delete</span>
                            </button>
                          )}
                        </div>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Bill Viewer / Printable Receipt Modal */}
      {selectedBill && (
        <BillReceipt
          items={selectedBill.items || []}
          total={Number(selectedBill.total)}
          subtotal={Number(selectedBill.subtotal || selectedBill.total)}
          gstAmount={Number(selectedBill.gst_amount || 0)}
          cgst={Number(selectedBill.cgst || 0)}
          sgst={Number(selectedBill.sgst || 0)}
          igst={Number(selectedBill.igst || 0)}
          gstRate={Number(selectedBill.gst_rate || 0)}
          gstEnabled={Boolean(selectedBill.gst_enabled)}
          shopDetails={selectedBill.shop_details || shopDetails}
          cashierName={selectedBill.cashier_name || 'Cashier'}
          billNumber={selectedBill.bill_number}
          customerName={selectedBill.customer_name}
          customerPhone={selectedBill.customer_phone}
          customerGstin={selectedBill.customer_gstin}
          paymentMode={selectedBill.payment_mode}
          amountReceived={selectedBill.amount_received}
          changeAmount={selectedBill.change_amount}
          roundedTotal={Number(selectedBill.total)}
          roundingAdjustment={selectedBill.rounding_adjustment}
          pricingTier={selectedBill.pricing_tier}
          couponDiscount={selectedBill.coupon_discount ? Number(selectedBill.coupon_discount) : undefined}
          couponCode={selectedBill.coupon_code}
          loyaltyDiscount={selectedBill.points_redeemed ? Number(selectedBill.points_redeemed) * Number(localStorage.getItem('pointValue') || '1') : undefined}
          date={selectedBill.date}
          billLocked={true}
          isDuplicate={isDuplicateSelected}
          onClose={() => {
            setSelectedBill(null);
            setIsDuplicateSelected(false);
          }}
        />
      )}
      {/* Owner Sales History Deletion Modal */}
      <DeleteSalesHistoryModal
        isOpen={showDeleteHistoryModal}
        onClose={() => setShowDeleteHistoryModal(false)}
        onSuccess={() => fetchBills(true)}
      />
    </SectorPage>
  );
}
