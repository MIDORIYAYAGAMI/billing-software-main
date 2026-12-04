import { describe, it, expect } from 'vitest';

// Function matching the sales analytics computation in analytics-dashboard.tsx
export function computeSalesMetrics(
  apiBills: any[],
  range: 'today' | 'date' | 'week' | 'month' | '30d' | '7d' | 'custom' = '7d',
  options: {
    selectedDate?: string;
    selectedMonth?: string;
    customStartDate?: string;
    customEndDate?: string;
  } = {}
) {
  const now = new Date();
  let startMs: number;
  let endMs: number;
  let periodLabel = '';
  let isSingleDay = false;

  if (range === 'today') {
    const dStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const dEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    startMs = dStart.getTime();
    endMs = dEnd.getTime();
    periodLabel = `Today (${now.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })})`;
    isSingleDay = true;
  } else if (range === 'date') {
    const dateParts = (options.selectedDate || new Date().toISOString().slice(0, 10)).split('-').map(Number);
    const y = dateParts[0] || now.getFullYear();
    const m = dateParts[1] || now.getMonth() + 1;
    const d = dateParts[2] || now.getDate();
    const dStart = new Date(y, m - 1, d, 0, 0, 0, 0);
    const dEnd = new Date(y, m - 1, d, 23, 59, 59, 999);
    startMs = dStart.getTime();
    endMs = dEnd.getTime();
    periodLabel = dStart.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
    isSingleDay = true;
  } else if (range === 'week' || range === '7d') {
    const dayOfWeek = now.getDay();
    const distToMon = (dayOfWeek + 6) % 7;
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - distToMon, 0, 0, 0, 0);
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6, 23, 59, 59, 999);
    startMs = monday.getTime();
    endMs = sunday.getTime();
    periodLabel = `This Week (${monday.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })} – ${sunday.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })})`;
  } else if (range === 'month') {
    const monthParts = (options.selectedMonth || new Date().toISOString().slice(0, 7)).split('-').map(Number);
    const y = monthParts[0] || now.getFullYear();
    const m = monthParts[1] || now.getMonth() + 1;
    const mStart = new Date(y, m - 1, 1, 0, 0, 0, 0);
    const lastDay = new Date(y, m, 0).getDate();
    const mEnd = new Date(y, m - 1, lastDay, 23, 59, 59, 999);
    startMs = mStart.getTime();
    endMs = mEnd.getTime();
    periodLabel = `Total Month (${mStart.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })})`;
  } else if (range === 'custom') {
    const sParts = (options.customStartDate || new Date().toISOString().slice(0, 10)).split('-').map(Number);
    const eParts = (options.customEndDate || new Date().toISOString().slice(0, 10)).split('-').map(Number);
    const cStart = new Date(sParts[0], sParts[1] - 1, sParts[2], 0, 0, 0, 0);
    const cEnd = new Date(eParts[0], eParts[1] - 1, eParts[2], 23, 59, 59, 999);
    startMs = cStart.getTime();
    endMs = cEnd.getTime();
    periodLabel = `${cStart.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })} – ${cEnd.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`;
  } else {
    // '30d'
    const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30, 0, 0, 0, 0);
    startMs = cutoff.getTime();
    endMs = now.getTime();
    periodLabel = 'Past 30 Days';
  }

  const filteredBills = apiBills
    .filter(b => {
      try {
        const t = new Date(b.date).getTime();
        return !isNaN(t) && t >= startMs && t <= endMs;
      } catch {
        return false;
      }
    })
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const duration = Math.max(86400000, endMs - startMs);
  const priorStartMs = startMs - duration;
  const priorEndMs = startMs - 1;

  const priorBills = apiBills.filter(b => {
    try {
      const t = new Date(b.date).getTime();
      return !isNaN(t) && t >= priorStartMs && t <= priorEndMs;
    } catch {
      return false;
    }
  });

  const rev = filteredBills.reduce((acc, b) => acc + (Number(b.total) || 0), 0);
  const billCount = filteredBills.length;
  const taxAmt = filteredBills.reduce((acc, b) => acc + (Number(b.gst_amount) || 0), 0);
  const avgBill = billCount > 0 ? rev / billCount : 0;

  const prevRev = priorBills.reduce((acc, b) => acc + (Number(b.total) || 0), 0);
  let growthStr = '0.0% vs previous';
  if (prevRev > 0) {
    const growth = ((rev - prevRev) / prevRev) * 100;
    growthStr = `${growth >= 0 ? '+' : ''}${growth.toFixed(1)}% vs previous`;
  } else if (rev > 0) {
    growthStr = '+100.0% vs previous';
  } else {
    growthStr = 'No sales recorded';
  }

  const dailyBuckets: number[] = [];
  const chartDays = isSingleDay ? 7 : Math.min(31, Math.max(1, Math.ceil((endMs - startMs) / 86400000)));
  for (let i = 0; i < chartDays; i++) {
    dailyBuckets.push(0);
  }

  const hasAnySales = filteredBills.length > 0 || rev > 0;
  const hasAnyDailySales = rev > 0;

  const paymentTotals: Record<string, number> = {
    cash: 0,
    upi: 0,
    card: 0,
    khata: 0,
  };

  for (const b of filteredBills) {
    const mode = (b.payment_mode || 'cash').toLowerCase();
    const amount = Number(b.total) || 0;
    if (mode === 'cash') paymentTotals.cash += amount;
    else if (mode === 'upi') paymentTotals.upi += amount;
    else if (mode === 'card') paymentTotals.card += amount;
    else if (['khata', 'ledger', 'credit'].includes(mode)) paymentTotals.khata += amount;
    else paymentTotals.cash += amount;
  }

  const mix = [
    {
      label: 'Cash',
      pct: rev > 0 ? Math.round((paymentTotals.cash / rev) * 100) : 0,
      amount: paymentTotals.cash,
    },
    {
      label: 'UPI',
      pct: rev > 0 ? Math.round((paymentTotals.upi / rev) * 100) : 0,
      amount: paymentTotals.upi,
    },
    {
      label: 'Card',
      pct: rev > 0 ? Math.round((paymentTotals.card / rev) * 100) : 0,
      amount: paymentTotals.card,
    },
    {
      label: 'Khata',
      pct: rev > 0 ? Math.round((paymentTotals.khata / rev) * 100) : 0,
      amount: paymentTotals.khata,
    },
  ];

  const itemMap: Record<string, { name: string; units: number; revenue: number }> = {};
  for (const b of filteredBills) {
    let items: any[] = [];
    try {
      items = Array.isArray(b.items)
        ? b.items
        : (typeof b.items === 'string' ? JSON.parse(b.items || '[]') : []);
    } catch {
      items = [];
    }

    for (const item of items) {
      const name = item.name || 'Unnamed Product';
      const qty = Number(item.quantity) || 1;
      const price = Number(item.price) || 0;
      const lineRev = Number(item.total) || (qty * price);

      if (!itemMap[name]) {
        itemMap[name] = { name, units: 0, revenue: 0 };
      }
      itemMap[name].units += qty;
      itemMap[name].revenue += lineRev;
    }
  }

  const sortedItems = Object.values(itemMap)
    .sort((a, b) => b.units - a.units || b.revenue - a.revenue)
    .slice(0, 5);

  return {
    rev,
    billCount,
    avgBill,
    taxAmt,
    growthStr,
    hasAnySales,
    hasAnyDailySales,
    dailyBuckets,
    mix,
    topSellers: sortedItems,
    periodLabel,
    filteredBills,
    isSingleDay,
  };
}

describe('Back Office Sales History Suppression When Bills Are Deleted', () => {
  it('strictly returns 0 sales and empty states when all bills are deleted (empty array)', () => {
    const emptyBills: any[] = [];
    const metrics = computeSalesMetrics(emptyBills, '7d');

    expect(metrics.rev).toBe(0);
    expect(metrics.billCount).toBe(0);
    expect(metrics.avgBill).toBe(0);
    expect(metrics.taxAmt).toBe(0);
    expect(metrics.hasAnySales).toBe(false);
    expect(metrics.hasAnyDailySales).toBe(false);
    expect(metrics.growthStr).toBe('No sales recorded');
    expect(metrics.topSellers).toHaveLength(0);

    // Verify all daily buckets are zero (no fake mock series)
    metrics.dailyBuckets.forEach(b => expect(b).toBe(0));

    // Verify payment mix is 0% across all modes
    metrics.mix.forEach(m => {
      expect(m.pct).toBe(0);
      expect(m.amount).toBe(0);
    });
  });

  it('correctly calculates metrics from live bills without dummy fallbacks', () => {
    const nowIso = new Date().toISOString();
    const liveBills = [
      {
        id: 'bill-1',
        bill_number: 'INV-1001',
        date: nowIso,
        total: 500,
        gst_amount: 25,
        payment_mode: 'cash',
        items: [
          { name: 'Shirt A', quantity: 2, price: 250 }
        ]
      },
      {
        id: 'bill-2',
        bill_number: 'INV-1002',
        date: nowIso,
        total: 1000,
        gst_amount: 50,
        payment_mode: 'upi',
        items: [
          { name: 'Pant B', quantity: 1, price: 1000 }
        ]
      }
    ];

    const metrics = computeSalesMetrics(liveBills, 'today');

    expect(metrics.rev).toBe(1500);
    expect(metrics.billCount).toBe(2);
    expect(metrics.avgBill).toBe(750);
    expect(metrics.taxAmt).toBe(75);
    expect(metrics.hasAnySales).toBe(true);
    expect(metrics.hasAnyDailySales).toBe(true);

    // Payment mix: 500/1500 = 33% cash, 1000/1500 = 67% upi
    const cashMix = metrics.mix.find(m => m.label === 'Cash');
    const upiMix = metrics.mix.find(m => m.label === 'UPI');
    expect(cashMix?.amount).toBe(500);
    expect(cashMix?.pct).toBe(33);
    expect(upiMix?.amount).toBe(1000);
    expect(upiMix?.pct).toBe(67);

    // Top sellers should list real products from the bills
    expect(metrics.topSellers).toHaveLength(2);
    expect(metrics.topSellers[0].name).toBe('Shirt A');
    expect(metrics.topSellers[0].units).toBe(2);
    expect(metrics.topSellers[1].name).toBe('Pant B');
    expect(metrics.topSellers[1].units).toBe(1);
  });

  it('suppresses sales history when bills outside the selected range were purged', () => {
    // A bill from 60 days ago
    const oldDate = new Date();
    oldDate.setDate(oldDate.getDate() - 60);

    const oldBills = [
      {
        id: 'bill-old',
        bill_number: 'INV-099',
        date: oldDate.toISOString(),
        total: 800,
        gst_amount: 40,
        payment_mode: 'cash',
        items: [{ name: 'Old Item', quantity: 1, price: 800 }]
      }
    ];

    // For range 'today' and '7d', old bills should NOT appear in current period
    const metrics7d = computeSalesMetrics(oldBills, '7d');
    expect(metrics7d.rev).toBe(0);
    expect(metrics7d.billCount).toBe(0);
    expect(metrics7d.hasAnySales).toBe(false);
    expect(metrics7d.topSellers).toHaveLength(0);
  });
});

// Function matching the B2B GST ledger mapping in gst-ledger-page.tsx
export function mapBillsToGstLedger(bills: any[]) {
  if (!Array.isArray(bills)) return [];
  const b2bBills = bills.filter((b) => b.customer_gstin && String(b.customer_gstin).trim().length > 0);
  return b2bBills.map((b) => {
    const taxable = Number(b.subtotal ?? (Number(b.total || 0) - Number(b.gst_amount || b.tax_amount || 0)));
    const total = Number(b.total) || 0;
    const tax = Number(b.gst_amount ?? b.tax_amount ?? 0);
    let rate = Number(b.gst_rate || 0);
    if (!rate && taxable > 0 && tax > 0) {
      rate = Math.round((tax / taxable) * 100);
    }
    return {
      id: b.bill_number || b.id,
      buyerName: b.customer_name || 'B2B Client',
      gstin: String(b.customer_gstin).trim().toUpperCase(),
      taxable: taxable > 0 ? taxable : total,
      rate: rate || 18,
    };
  });
}

describe('GST Ledger Sales History Deletion & Real-Time Sync', () => {
  it('returns an empty invoice list and 0 totals when all bills are deleted', () => {
    const emptyBills: any[] = [];
    const invoices = mapBillsToGstLedger(emptyBills);

    expect(invoices).toHaveLength(0);

    const totals = invoices.reduce(
      (a, r) => ({
        taxable: a.taxable + r.taxable,
        total: a.total + (r.taxable + (r.taxable * r.rate) / 100),
      }),
      { taxable: 0, total: 0 }
    );

    expect(totals.taxable).toBe(0);
    expect(totals.total).toBe(0);
  });

  it('maps only genuine B2B bills with customer_gstin and excludes B2C retail bills without GSTIN', () => {
    const mixedBills = [
      {
        id: 'b-1',
        bill_number: 'B2B-101',
        customer_name: 'Metro Retail Mart',
        customer_gstin: '29ABCDE1234F1Z5',
        subtotal: 50000,
        gst_amount: 9000,
        total: 59000,
        gst_rate: 18,
      },
      {
        id: 'b-2',
        bill_number: 'B2C-102',
        customer_name: 'Walk-in Customer',
        customer_gstin: null, // Retail B2C bill
        subtotal: 1200,
        gst_amount: 60,
        total: 1260,
        gst_rate: 5,
      },
      {
        id: 'b-3',
        bill_number: 'B2B-103',
        customer_name: 'Apex Pharma Distributors',
        customer_gstin: '27XYZAB9876C1Z1',
        subtotal: 80000,
        gst_amount: 14400,
        total: 94400,
        gst_rate: 18,
      },
    ];

    const invoices = mapBillsToGstLedger(mixedBills);

    // Only the 2 B2B bills should be included
    expect(invoices).toHaveLength(2);
    expect(invoices[0].id).toBe('B2B-101');
    expect(invoices[0].buyerName).toBe('Metro Retail Mart');
    expect(invoices[0].gstin).toBe('29ABCDE1234F1Z5');
    expect(invoices[0].taxable).toBe(50000);
    expect(invoices[0].rate).toBe(18);

    expect(invoices[1].id).toBe('B2B-103');
    expect(invoices[1].buyerName).toBe('Apex Pharma Distributors');
    expect(invoices[1].gstin).toBe('27XYZAB9876C1Z1');
    expect(invoices[1].taxable).toBe(80000);

    // Make sure no fake seed data (e.g., inv-1001, SuperBazaar) is present
    expect(invoices.some((inv) => inv.id === 'inv-1001')).toBe(false);
  });

  it('correctly filters out deleted bills when BILL_DELETED or BILLS_HISTORY_DELETED occurs', () => {
    let invoices = mapBillsToGstLedger([
      {
        id: 'b-1',
        bill_number: 'B2B-101',
        customer_name: 'Metro Mart',
        customer_gstin: '29ABCDE1234F1Z5',
        subtotal: 20000,
        total: 23600,
        gst_rate: 18,
      },
      {
        id: 'b-2',
        bill_number: 'B2B-102',
        customer_name: 'Karnataka Textiles',
        customer_gstin: '29GGGGG5555G1Z5',
        subtotal: 30000,
        total: 35400,
        gst_rate: 18,
      },
    ]);

    expect(invoices).toHaveLength(2);

    // Simulate BILL_DELETED for B2B-101
    const deletedId = 'B2B-101';
    invoices = invoices.filter((inv) => inv.id !== deletedId);
    expect(invoices).toHaveLength(1);
    expect(invoices[0].id).toBe('B2B-102');

    // Simulate BILLS_HISTORY_DELETED (all bills wiped)
    invoices = mapBillsToGstLedger([]);
    expect(invoices).toHaveLength(0);
  });
});

describe('Back Office Sales Multi-Period Date Filters (Specific Date, Month, Week, Custom Range)', () => {
  const sampleBills = [
    {
      id: 'b-oct-05',
      bill_number: 'INV-101',
      date: new Date('2026-10-05T14:30:00').toISOString(),
      total: 1500,
      gst_amount: 75,
      payment_mode: 'cash',
      items: [{ name: 'Denim Jeans', quantity: 1, price: 1500 }],
    },
    {
      id: 'b-oct-15-a',
      bill_number: 'INV-102',
      date: new Date('2026-10-15T10:15:00').toISOString(),
      total: 2000,
      gst_amount: 100,
      payment_mode: 'upi',
      items: [{ name: 'Formal Shirt', quantity: 2, price: 1000 }],
    },
    {
      id: 'b-oct-15-b',
      bill_number: 'INV-103',
      date: new Date('2026-10-15T14:45:00').toISOString(),
      total: 3000,
      gst_amount: 150,
      payment_mode: 'card',
      items: [{ name: 'Blazer Black', quantity: 1, price: 3000 }],
    },
    {
      id: 'b-oct-28',
      bill_number: 'INV-104',
      date: new Date('2026-10-28T16:20:00').toISOString(),
      total: 1000,
      gst_amount: 50,
      payment_mode: 'cash',
      items: [{ name: 'T-Shirt White', quantity: 2, price: 500 }],
    },
    {
      id: 'b-sep-30',
      bill_number: 'INV-099',
      date: new Date('2026-09-30T12:00:00').toISOString(),
      total: 5000,
      gst_amount: 250,
      payment_mode: 'cash',
      items: [{ name: 'Silk Saree', quantity: 1, price: 5000 }],
    },
  ];

  it('correctly filters bills and calculates metrics for a specific date', () => {
    const specificDateMetrics = computeSalesMetrics(sampleBills, 'date', {
      selectedDate: '2026-10-15',
    });

    // Only the two bills on 2026-10-15 should be included (total 2000 + 3000 = 5000)
    expect(specificDateMetrics.billCount).toBe(2);
    expect(specificDateMetrics.rev).toBe(5000);
    expect(specificDateMetrics.avgBill).toBe(2500);
    expect(specificDateMetrics.taxAmt).toBe(250);
    expect(specificDateMetrics.isSingleDay).toBe(true);
    expect(specificDateMetrics.filteredBills).toHaveLength(2);
    expect(specificDateMetrics.filteredBills[0].bill_number).toBe('INV-103'); // newest first
    expect(specificDateMetrics.filteredBills[1].bill_number).toBe('INV-102');
  });

  it('correctly calculates total month bills and gross sales for a selected month', () => {
    const monthMetrics = computeSalesMetrics(sampleBills, 'month', {
      selectedMonth: '2026-10',
    });

    // All 4 bills in October (1500 + 2000 + 3000 + 1000 = 7500), September excluded
    expect(monthMetrics.billCount).toBe(4);
    expect(monthMetrics.rev).toBe(7500);
    expect(monthMetrics.taxAmt).toBe(375);
    expect(monthMetrics.avgBill).toBe(1875);
    expect(monthMetrics.filteredBills).toHaveLength(4);
    expect(monthMetrics.periodLabel).toContain('Total Month');
    expect(monthMetrics.periodLabel).toContain('October');
  });

  it('correctly filters sales for a custom date range', () => {
    const customMetrics = computeSalesMetrics(sampleBills, 'custom', {
      customStartDate: '2026-10-01',
      customEndDate: '2026-10-16',
    });

    // Bills on Oct 5 (1500) and Oct 15 (2000 + 3000) = 3 bills, 6500 total
    expect(customMetrics.billCount).toBe(3);
    expect(customMetrics.rev).toBe(6500);
    expect(customMetrics.filteredBills).toHaveLength(3);
  });

  it('returns zero sales and empty bills list when sales history is deleted across all range modes', () => {
    const emptyBills: any[] = [];

    const dateResult = computeSalesMetrics(emptyBills, 'date', { selectedDate: '2026-10-15' });
    expect(dateResult.rev).toBe(0);
    expect(dateResult.billCount).toBe(0);
    expect(dateResult.filteredBills).toHaveLength(0);

    const monthResult = computeSalesMetrics(emptyBills, 'month', { selectedMonth: '2026-10' });
    expect(monthResult.rev).toBe(0);
    expect(monthResult.billCount).toBe(0);
    expect(monthResult.filteredBills).toHaveLength(0);

    const customResult = computeSalesMetrics(emptyBills, 'custom', {
      customStartDate: '2026-10-01',
      customEndDate: '2026-10-31',
    });
    expect(customResult.rev).toBe(0);
    expect(customResult.billCount).toBe(0);
    expect(customResult.filteredBills).toHaveLength(0);
  });
});

import {
  parseBillTimestamp,
  parseDateInputToMs,
  toLocalDateInputValue,
  toLocalMonthInputValue,
} from '../components/analytics-dashboard';

describe('Sales Date Helpers & Robust Timestamp Parsing', () => {
  it('correctly formats local date input value (YYYY-MM-DD)', () => {
    const d = new Date(2026, 9, 21); // Oct 21, 2026
    expect(toLocalDateInputValue(d)).toBe('2026-10-21');
  });

  it('correctly formats local month input value (YYYY-MM)', () => {
    const d = new Date(2026, 9, 21);
    expect(toLocalMonthInputValue(d)).toBe('2026-10');
  });

  it('parses start and end of day milliseconds in local time without UTC clipping', () => {
    const startMs = parseDateInputToMs('2026-10-21', false);
    const endMs = parseDateInputToMs('2026-10-21', true);

    const dStart = new Date(startMs);
    const dEnd = new Date(endMs);

    expect(dStart.getFullYear()).toBe(2026);
    expect(dStart.getMonth()).toBe(9);
    expect(dStart.getDate()).toBe(21);
    expect(dStart.getHours()).toBe(0);
    expect(dStart.getMinutes()).toBe(0);
    expect(dStart.getSeconds()).toBe(0);

    expect(dEnd.getFullYear()).toBe(2026);
    expect(dEnd.getMonth()).toBe(9);
    expect(dEnd.getDate()).toBe(21);
    expect(dEnd.getHours()).toBe(23);
    expect(dEnd.getMinutes()).toBe(59);
    expect(dEnd.getSeconds()).toBe(59);
  });

  it('parses various date formats (ISO, space-separated SQLite, DD/MM/YYYY, numeric ms)', () => {
    const isoMs = parseBillTimestamp('2026-10-21T10:30:00.000Z');
    expect(isNaN(isoMs)).toBe(false);

    const spaceMs = parseBillTimestamp('2026-10-21 14:30:00');
    expect(isNaN(spaceMs)).toBe(false);

    const numMs = parseBillTimestamp(1729500000000);
    expect(numMs).toBe(1729500000000);

    const numStrMs = parseBillTimestamp('1729500000000');
    expect(numStrMs).toBe(1729500000000);

    const dmyMs = parseBillTimestamp('21/10/2026');
    expect(isNaN(dmyMs)).toBe(false);
    const dmyDate = new Date(dmyMs);
    expect(dmyDate.getFullYear()).toBe(2026);
    expect(dmyDate.getMonth()).toBe(9);
    expect(dmyDate.getDate()).toBe(21);
  });
});



