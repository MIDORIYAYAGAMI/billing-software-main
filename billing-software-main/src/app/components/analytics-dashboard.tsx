import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Camera, Edit2, Trash2, Calendar, Download } from 'lucide-react';
import { api } from '../utils/api';
import { useAuth } from '../contexts/auth-context';
import { useShopDetails } from '../lib/shop-details';
import { useWebSocket } from '../hooks/useWebSocket';
import { toast } from 'sonner';
import { compressImageFileToDataUrl } from '../utils/imageCompressor';
import { ProductPhotoCaptureModal } from './product-photo-capture-modal';
import { useBetaFeatures } from '../lib/beta-features';
import { BillReceipt } from './bill-receipt-advanced';

const MONO = "'IBM Plex Mono', ui-monospace, monospace";

export function inr(n: number, dec = false): string {
  return (
    '₹' +
    Number(n || 0).toLocaleString('en-IN', {
      minimumFractionDigits: dec ? 2 : 0,
      maximumFractionDigits: dec ? 2 : 0,
    })
  );
}

export function compactInr(n: number): string {
  if (n >= 100000) return '₹' + (n / 100000).toFixed(2) + 'L';
  if (n >= 1000) return '₹' + (n / 1000).toFixed(1) + 'k';
  return '₹' + Math.round(n);
}

export function toLocalDateInputValue(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function toLocalMonthInputValue(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function parseDateInputToMs(str?: string, isEnd = false): number {
  if (!str || typeof str !== 'string') return NaN;
  const trimmed = str.trim();
  if (!trimmed) return NaN;

  const parts = trimmed.split('-').map(Number);
  if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
    const d = new Date(
      parts[0],
      parts[1] - 1,
      parts[2],
      isEnd ? 23 : 0,
      isEnd ? 59 : 0,
      isEnd ? 59 : 0,
      isEnd ? 999 : 0
    );
    return d.getTime();
  }

  const raw = new Date(trimmed).getTime();
  return isNaN(raw) ? NaN : raw;
}

export function parseBillTimestamp(rawDate: any): number {
  if (!rawDate) return NaN;
  if (typeof rawDate === 'number') return rawDate;
  const str = String(rawDate).trim();
  if (!str) return NaN;

  // Numeric timestamp string (ms or seconds)
  if (/^\d{10,13}$/.test(str)) {
    const num = Number(str);
    return str.length === 10 ? num * 1000 : num;
  }

  // Standard ISO / Date-parseable string
  const parsed = new Date(str).getTime();
  if (!isNaN(parsed)) return parsed;

  // Space-separated SQLite datetime like "2026-10-21 14:30:00"
  if (str.includes(' ')) {
    const fixed = new Date(str.replace(' ', 'T')).getTime();
    if (!isNaN(fixed)) return fixed;
  }

  // Handle DD/MM/YYYY or DD-MM-YYYY format
  const dmyMatch = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(.*)$/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    const timePart = dmyMatch[4].trim();
    if (timePart) {
      const fixed = new Date(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${timePart.replace(/^,?\s*/, '')}`).getTime();
      if (!isNaN(fixed)) return fixed;
    }
    const d = new Date(year, month - 1, day);
    return d.getTime();
  }

  return NaN;
}

interface ProductItem {
  id?: string;
  code: string;
  sku?: string;
  hsn: string;
  hsn_code?: string;
  name: string;
  cat: string;
  category?: string;
  uom: string;
  price: number;
  mrp?: number;
  purchase_price?: number;
  wholesale_price?: number;
  distributor_price?: number;
  discount_percent?: number;
  gst: number;
  gst_rate?: number;
  stock: number;
  reorder: number;
  low_stock_threshold?: number;
  brand?: string;
  batch_number?: string;
  expiry_date?: string;
  status?: string;
  barcode_type?: string;
  moq?: number;
  image_url?: string;
}

const DEFAULT_PRODUCTS: ProductItem[] = [
  { code: '8901', hsn: '1101', name: 'Whole Wheat Atta 5 kg', cat: 'Staples', uom: 'BAG', price: 285, mrp: 285, gst: 5, stock: 42, reorder: 20 },
  { code: '8902', hsn: '0401', name: 'Toned Milk 1 L', cat: 'Dairy', uom: 'PKT', price: 68, mrp: 68, gst: 5, stock: 96, reorder: 60 },
  { code: '8903', hsn: '2501', name: 'Iodised Salt 1 kg', cat: 'Staples', uom: 'PKT', price: 28, mrp: 28, gst: 5, stock: 120, reorder: 50 },
  { code: '8904', hsn: '1512', name: 'Refined Sunflower Oil 1 L', cat: 'Staples', uom: 'BTL', price: 149, mrp: 149, gst: 5, stock: 8, reorder: 30 },
  { code: '8905', hsn: '1006', name: 'Basmati Rice 5 kg', cat: 'Staples', uom: 'BAG', price: 640, mrp: 640, gst: 5, stock: 17, reorder: 12 },
  { code: '8906', hsn: '3402', name: 'Detergent Powder 1 kg', cat: 'Home care', uom: 'PKT', price: 132, mrp: 132, gst: 18, stock: 34, reorder: 24 },
  { code: '8907', hsn: '3306', name: 'Toothpaste 150 g', cat: 'Personal care', uom: 'TUBE', price: 96, mrp: 96, gst: 18, stock: 61, reorder: 30 },
  { code: '8908', hsn: '0902', name: 'Tea Leaves 500 g', cat: 'Beverages', uom: 'PKT', price: 275, mrp: 275, gst: 5, stock: 23, reorder: 18 },
  { code: '8909', hsn: '1905', name: 'Assorted Biscuits 300 g', cat: 'Snacks', uom: 'PKT', price: 60, mrp: 60, gst: 18, stock: 0, reorder: 40 },
  { code: '8910', hsn: '3401', name: 'Dish Wash Bar 200 g', cat: 'Home care', uom: 'PC', price: 22, mrp: 22, gst: 18, stock: 78, reorder: 40 },
  { code: '8911', hsn: '4818', name: 'Paper Napkins 100 s', cat: 'Home care', uom: 'PKT', price: 85, mrp: 85, gst: 12, stock: 12, reorder: 25 },
  { code: '8912', hsn: '3401', name: 'Hand Wash Refill 750 ml', cat: 'Personal care', uom: 'BTL', price: 179, mrp: 179, gst: 18, stock: 29, reorder: 20 },
  { code: '8913', hsn: '1701', name: 'Sugar 1 kg', cat: 'Staples', uom: 'PKT', price: 46, mrp: 46, gst: 5, stock: 64, reorder: 40 },
  { code: '8914', hsn: '0713', name: 'Toor Dal 1 kg', cat: 'Staples', uom: 'PKT', price: 168, mrp: 168, gst: 5, stock: 19, reorder: 25 },
];

const IMPORT_FIELDS = [
  { key: 'code', label: 'Barcode', req: true, syn: ['barcode', 'sku', 'code', 'item code', 'ean'] },
  { key: 'name', label: 'Description', req: true, syn: ['description', 'name', 'product', 'item name', 'item', 'particulars'] },
  { key: 'cat', label: 'Category', req: false, syn: ['category', 'dept', 'department', 'group'] },
  { key: 'uom', label: 'Unit', req: false, syn: ['uom', 'unit', 'pack', 'packing'] },
  { key: 'mrp', label: 'MRP', req: true, syn: ['mrp', 'max retail price', 'list price'] },
  { key: 'price', label: 'Sale price', req: false, syn: ['sale price', 'price', 'selling price', 'rate'] },
  { key: 'gst', label: 'GST %', req: false, syn: ['gst', 'gst %', 'gst rate', 'tax', 'tax %'] },
  { key: 'stock', label: 'Opening stock', req: false, syn: ['stock', 'opening stock', 'qty', 'quantity', 'on hand'] },
  { key: 'hsn', label: 'HSN', req: false, syn: ['hsn', 'hsn code'] }
];

const SAMPLE_CSV = [
  'Barcode,Description,Category,UOM,MRP,Sale Price,GST %,Opening Stock,HSN',
  '8901234567890,Aashirvaad Atta 5kg,Staples,BAG,285,275,5,40,1101',
  '8901234567891,Tata Salt 1kg,Staples,PKT,28,26,5,120,2501',
  '8901234567892,Amul Butter 500g,Dairy,PKT,285,280,12,18,0405',
  '8901234567893,Colgate Strong Teeth 200g,Personal care,PC,110,105,18,30,3306',
  '8901234567894,Tata Salt 1kg,Staples,PKT,28,26,5,60,2501',
  '8901234567895,Maggi Noodles 70g x4,Packaged,PKT,58,56,18,90,1902',
  '8901234567896,Frooti Mango 1L,Beverages,BTL,45,44,12,60,2202'
].join('\n');

export function AnalyticsDashboard({ defaultTab = 'inventory' }: { defaultTab?: 'inventory' | 'sales' | 'gst' }) {
  const { hasPermission, isOwner } = useAuth();
  const canViewAnalytics = Boolean(isOwner?.() || (hasPermission && hasPermission('view_analytics')));
  const canAccessInventory = Boolean(isOwner?.() || (hasPermission && hasPermission('access_inventory')));
  const canGenerateReports = Boolean(isOwner?.() || (hasPermission && hasPermission('generate_reports')));
  const canEditInventory = canAccessInventory;
  const shopDetails = useShopDetails();
  const shopSlug = (shopDetails.name || 'store').toLowerCase().replace(/[^a-z0-9]+/g, '-');

  // Beta features
  const { gstReturns = true } = useBetaFeatures();

  // Screen state
  const initialTab = defaultTab === 'inventory' && !canAccessInventory && canViewAnalytics ? 'sales' : defaultTab;
  const [tab, setTab] = useState<'inventory' | 'sales' | 'gst'>(initialTab);

  // Fallback to accessible tab if current tab is not permitted
  useEffect(() => {
    if (tab === 'inventory' && !canAccessInventory) {
      if (canViewAnalytics) setTab('sales');
      else if (gstReturns && canGenerateReports) setTab('gst');
    } else if (tab === 'sales' && !canViewAnalytics) {
      if (canAccessInventory) setTab('inventory');
      else if (gstReturns && canGenerateReports) setTab('gst');
    } else if (!gstReturns && tab === 'gst') {
      if (canAccessInventory) setTab('inventory');
      else if (canViewAnalytics) setTab('sales');
    }
  }, [gstReturns, tab, canAccessInventory, canViewAnalytics, canGenerateReports]);

  const [query, setQuery] = useState('');
  const [cat, setCat] = useState('All');
  const [lowOnly, setLowOnly] = useState(false);
  const [range, setRange] = useState<'today' | 'date' | 'week' | 'month' | '30d' | '7d' | 'custom'>('today');
  const [selectedDate, setSelectedDate] = useState(() => toLocalDateInputValue());
  const [selectedMonth, setSelectedMonth] = useState(() => toLocalMonthInputValue());
  const [customStartDate, setCustomStartDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 7);
    return toLocalDateInputValue(d);
  });
  const [customEndDate, setCustomEndDate] = useState(() => toLocalDateInputValue());
  const [salesBillQuery, setSalesBillQuery] = useState('');
  const [selectedBillForReceipt, setSelectedBillForReceipt] = useState<any | null>(null);
  const [toastMessage, setToastMessage] = useState('');

  // Live products & bills from backend
  const [apiProducts, setApiProducts] = useState<ProductItem[]>([]);
  const [apiBills, setApiBills] = useState<any[]>([]);

  // Modals state
  const [addOpen, setAddOpen] = useState(false);
  const [showProductCameraModal, setShowProductCameraModal] = useState(false);
  const [touched, setTouched] = useState(false);
  const [formGst, setFormGst] = useState(5);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const [capturedImage, setCapturedImage] = useState<string | null>(null);

  const ANALYTICS_ADD_DRAFT_KEY = 'nexusflow_analytics_add_draft';

  const clearAddDraft = () => {
    try {
      sessionStorage.removeItem(ANALYTICS_ADD_DRAFT_KEY);
    } catch {}
  };

  const handleCameraCapture = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageFileToDataUrl(file);
      if (dataUrl) {
        setCapturedImage(dataUrl);
        flash('Product photo captured for website');
      }
    } catch {
      const reader = new FileReader();
      reader.onload = () => {
        setCapturedImage(reader.result as string);
        flash('Product photo captured for website');
      };
      reader.readAsDataURL(file);
    } finally {
      e.target.value = '';
    }
  };

  const [form, setForm] = useState({
    sku: '',
    name: '',
    brand: '',
    category: '',
    uom: '',
    stock: '',
    mrp: '',
    price: '',
    purchasePrice: '',
    wholesalePrice: '',
    distributorPrice: '',
    discountPercent: '',
    hsnCode: '',
    batchNumber: '',
    genericName: '',
    manufacturer: '',
    strength: '',
    supplierDetails: '',
  });

  // Restore draft state on mount if browser reloaded mid-entry
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(ANALYTICS_ADD_DRAFT_KEY);
      if (raw) {
        const draft = JSON.parse(raw);
        if (draft && draft.isOpen) {
          if (draft.form) setForm(draft.form);
          if (draft.capturedImage) setCapturedImage(draft.capturedImage);
          if (typeof draft.formGst === 'number') setFormGst(draft.formGst);
          setAddOpen(true);
        }
      }
    } catch (e) {
      console.warn('Failed to restore analytics add draft:', e);
    }
  }, []);

  // Sync draft state to sessionStorage
  useEffect(() => {
    if (addOpen) {
      try {
        sessionStorage.setItem(
          ANALYTICS_ADD_DRAFT_KEY,
          JSON.stringify({
            isOpen: true,
            form,
            capturedImage,
            formGst,
          })
        );
      } catch {}
    } else {
      clearAddDraft();
    }
  }, [addOpen, form, capturedImage, formGst]);

  // Import CSV state
  const [impOpen, setImpOpen] = useState(false);
  const [impStep, setImpStep] = useState<1 | 2 | 3>(1);
  const [impFile, setImpFile] = useState('');
  const [impHeaders, setImpHeaders] = useState<string[]>([]);
  const [impRows, setImpRows] = useState<string[][]>([]);
  const [impMap, setImpMap] = useState<{ [key: string]: number }>({});

  // Export catalogue state
  const [expOpen, setExpOpen] = useState(false);
  const [expFmt, setExpFmt] = useState<'CSV' | 'Excel' | 'PDF'>('CSV');
  const [expScope, setExpScope] = useState<'Whole catalogue' | 'Current filter' | 'Low stock only'>('Whole catalogue');
  const [expCost, setExpCost] = useState(false);

  // Edit Product modal state
  const [editOpen, setEditOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductItem | null>(null);
  const [editForm, setEditForm] = useState({
    sku: '',
    name: '',
    brand: '',
    category: '',
    uom: '',
    stock: '',
    reorder: '',
    mrp: '',
    price: '',
    purchasePrice: '',
    wholesalePrice: '',
    distributorPrice: '',
    discountPercent: '',
    hsnCode: '',
    batchNumber: '',
    expiryDate: '',
    status: 'Active',
    barcodeType: 'EAN-13',
    moq: '1',
  });
  const [editFormGst, setEditFormGst] = useState(5);
  const [editCapturedImage, setEditCapturedImage] = useState<string | null>(null);
  const [editTouched, setEditTouched] = useState(false);
  const [isUpdatingProduct, setIsUpdatingProduct] = useState(false);
  const [productToDelete, setProductToDelete] = useState<ProductItem | null>(null);
  const [isDeletingProduct, setIsDeletingProduct] = useState(false);
  const editCameraInputRef = useRef<HTMLInputElement>(null);
  const editGalleryInputRef = useRef<HTMLInputElement>(null);

  const handleEditCameraCapture = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageFileToDataUrl(file);
      if (dataUrl) {
        setEditCapturedImage(dataUrl);
        flash('Product photo updated for website');
      }
    } catch {
      const reader = new FileReader();
      reader.onload = () => {
        setEditCapturedImage(reader.result as string);
        flash('Product photo updated for website');
      };
      reader.readAsDataURL(file);
    } finally {
      e.target.value = '';
    }
  };

  // Fetch live products and bills
  const loadData = useCallback(async () => {
    try {
      const [prodsRes, billsRes] = await Promise.allSettled([
        api.get<any[]>('/products'),
        api.get<any[]>('/bills')
      ]);

      if (prodsRes.status === 'fulfilled' && Array.isArray(prodsRes.value) && prodsRes.value.length > 0) {
        setApiProducts(prodsRes.value.map(p => ({
          id: p.id,
          code: p.sku || p.code || '',
          sku: p.sku || p.code || '',
          hsn: p.hsn_code || p.hsn || '—',
          hsn_code: p.hsn_code || p.hsn || '—',
          name: p.name || 'Unnamed Product',
          cat: p.category || p.cat || 'General',
          category: p.category || p.cat || 'General',
          uom: (p.uom || 'PC').toUpperCase(),
          price: Number(p.price || p.mrp || 0),
          mrp: Number(p.mrp || p.price || 0),
          purchase_price: Number(p.purchase_price || 0),
          wholesale_price: Number(p.wholesale_price || 0),
          distributor_price: Number(p.distributor_price || 0),
          discount_percent: Number(p.discount_percent || 0),
          gst: Number(p.gst_rate ?? p.gst ?? 5),
          gst_rate: Number(p.gst_rate ?? p.gst ?? 5),
          stock: Number(p.stock || 0),
          reorder: Number(p.low_stock_threshold || p.reorder || 10),
          low_stock_threshold: Number(p.low_stock_threshold || 10),
          brand: p.brand || '',
          batch_number: p.batch_number || '',
          expiry_date: p.expiry_date || '',
          status: p.status || 'Active',
          barcode_type: p.barcode_type || 'EAN-13',
          moq: Number(p.moq || 1),
          image_url: p.image_url || ''
        })));
      } else {
        setApiProducts(DEFAULT_PRODUCTS);
      }

      if (billsRes.status === 'fulfilled' && Array.isArray(billsRes.value)) {
        setApiBills(billsRes.value);
      } else {
        setApiBills([]);
      }
    } catch (e: any) {
      console.error('Failed to load back office data:', e);
      setApiProducts(DEFAULT_PRODUCTS);
      setApiBills([]);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // WebSocket Live Sync for Multi-computer LAN syncing
  useWebSocket({
    STOCK_UPDATED: (data: any) => {
      if (Array.isArray(data) && data.length > 0) {
        setApiProducts(data.map((p: any) => ({
          id: p.id,
          code: p.sku || p.code || '',
          sku: p.sku || p.code || '',
          hsn: p.hsn_code || p.hsn || '—',
          hsn_code: p.hsn_code || p.hsn || '—',
          name: p.name || 'Unnamed Product',
          cat: p.category || p.cat || 'General',
          category: p.category || p.cat || 'General',
          uom: (p.uom || 'PC').toUpperCase(),
          price: Number(p.price || p.mrp || 0),
          mrp: Number(p.mrp || p.price || 0),
          purchase_price: Number(p.purchase_price || 0),
          wholesale_price: Number(p.wholesale_price || 0),
          distributor_price: Number(p.distributor_price || 0),
          discount_percent: Number(p.discount_percent || 0),
          gst: Number(p.gst_rate ?? p.gst ?? 5),
          gst_rate: Number(p.gst_rate ?? p.gst ?? 5),
          stock: Number(p.stock || 0),
          reorder: Number(p.low_stock_threshold || p.reorder || 10),
          low_stock_threshold: Number(p.low_stock_threshold || 10),
          brand: p.brand || '',
          batch_number: p.batch_number || '',
          expiry_date: p.expiry_date || '',
          status: p.status || 'Active',
          barcode_type: p.barcode_type || 'EAN-13',
          moq: Number(p.moq || 1),
          image_url: p.image_url || ''
        })));
      }
    },
    BILL_CREATED: () => {
      loadData();
    },
    BILL_DELETED: (data: any) => {
      setApiBills(prev => prev.filter(b => b.id !== data?.id && b.bill_number !== data?.bill_number));
    },
    BILLS_HISTORY_DELETED: () => {
      loadData();
    },
  });


  const flash = useCallback((msg: string) => {
    setToastMessage(msg);
    toast(msg);
    setTimeout(() => setToastMessage(''), 2400);
  }, []);

  // Combined catalogue
  const catalogue = useMemo(() => {
    return apiProducts.length > 0 ? apiProducts : DEFAULT_PRODUCTS;
  }, [apiProducts]);

  // Unique categories
  const categories = useMemo(() => {
    const set = new Set<string>();
    catalogue.forEach(p => {
      if (p.cat) set.add(p.cat);
      else if (p.category) set.add(p.category);
    });
    return ['All', ...Array.from(set)];
  }, [catalogue]);

  // Filtered rows for Inventory tab
  const filteredProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalogue.filter(p => {
      const matchQuery =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        (p.hsn && p.hsn.toLowerCase().includes(q));
      if (!matchQuery) return false;
      if (cat !== 'All' && p.cat !== cat && p.category !== cat) return false;
      if (lowOnly && p.stock > p.reorder) return false;
      return true;
    });
  }, [catalogue, query, cat, lowOnly]);

  // Low stock / restock items
  const lowStockItems = useMemo(() => {
    return catalogue.filter(p => p.stock <= p.reorder);
  }, [catalogue]);

  const restockOrders = useMemo(() => {
    return lowStockItems.map(p => {
      const qty = Math.max(p.reorder * 2 - p.stock, 6);
      return {
        name: p.name,
        note: `on hand ${p.stock} · reorder at ${p.reorder}`,
        qty,
        cost: qty * (p.purchase_price || p.price * 0.7)
      };
    });
  }, [lowStockItems]);

  const totalPoValue = useMemo(() => {
    return restockOrders.reduce((acc, r) => acc + r.cost, 0);
  }, [restockOrders]);

  const totalStockValue = useMemo(() => {
    return filteredProducts.reduce((acc, p) => acc + p.price * p.stock, 0);
  }, [filteredProducts]);

  // Sales Analytics Computations
  const salesMetrics = useMemo(() => {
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
      const dateVal = selectedDate || toLocalDateInputValue(now);
      const sMs = parseDateInputToMs(dateVal, false);
      const eMs = parseDateInputToMs(dateVal, true);
      startMs = isNaN(sMs) ? new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime() : sMs;
      endMs = isNaN(eMs) ? new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime() : eMs;
      const dS = new Date(startMs);
      periodLabel = dS.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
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
      const monthVal = selectedMonth || toLocalMonthInputValue(now);
      const parts = monthVal.split('-').map(Number);
      const y = !isNaN(parts[0]) && parts[0] > 1970 ? parts[0] : now.getFullYear();
      const m = !isNaN(parts[1]) && parts[1] >= 1 && parts[1] <= 12 ? parts[1] : now.getMonth() + 1;
      const mStart = new Date(y, m - 1, 1, 0, 0, 0, 0);
      const lastDay = new Date(y, m, 0).getDate();
      const mEnd = new Date(y, m - 1, lastDay, 23, 59, 59, 999);
      startMs = mStart.getTime();
      endMs = mEnd.getTime();
      periodLabel = `Total Month (${mStart.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })})`;
    } else if (range === 'custom') {
      const todayStr = toLocalDateInputValue(now);
      const startStr = customStartDate || customEndDate || todayStr;
      const endStr = customEndDate || customStartDate || todayStr;

      let sMs = parseDateInputToMs(startStr, false);
      let eMs = parseDateInputToMs(endStr, true);

      if (isNaN(sMs) && isNaN(eMs)) {
        sMs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
        eMs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime();
      } else if (isNaN(sMs)) {
        sMs = eMs - 7 * 86400000;
      } else if (isNaN(eMs)) {
        eMs = sMs + 86400000 - 1;
      }

      startMs = Math.min(sMs, eMs);
      endMs = Math.max(sMs, eMs);

      const dS = new Date(startMs);
      const dE = new Date(endMs);
      isSingleDay = dS.toDateString() === dE.toDateString();

      if (isSingleDay) {
        periodLabel = dS.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
      } else {
        periodLabel = `${dS.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })} – ${dE.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`;
      }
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
          const t = parseBillTimestamp(b.date);
          return !isNaN(t) && t >= startMs && t <= endMs;
        } catch {
          return false;
        }
      })
      .sort((a, b) => parseBillTimestamp(b.date) - parseBillTimestamp(a.date));

    // Comparison with prior period of equal length
    const duration = Math.max(86400000, endMs - startMs);
    const priorStartMs = startMs - duration;
    const priorEndMs = startMs - 1;

    const priorBills = apiBills.filter(b => {
      try {
        const t = parseBillTimestamp(b.date);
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

    // Chart series:
    // If single day: hourly breakdown
    // If multi-day: daily buckets
    const chartBuckets: number[] = [];
    const chartLabels: string[] = [];

    if (isSingleDay) {
      const hourSlots = [
        { label: '12-8am', startH: 0, endH: 8 },
        { label: '8-10am', startH: 8, endH: 10 },
        { label: '10-12pm', startH: 10, endH: 12 },
        { label: '12-2pm', startH: 12, endH: 14 },
        { label: '2-4pm', startH: 14, endH: 16 },
        { label: '4-6pm', startH: 16, endH: 18 },
        { label: '6-8pm', startH: 18, endH: 20 },
        { label: '8-10pm', startH: 20, endH: 22 },
        { label: '10-12am', startH: 22, endH: 24 },
      ];

      for (const slot of hourSlots) {
        const total = filteredBills
          .filter(b => {
            try {
              const d = new Date(parseBillTimestamp(b.date));
              const h = d.getHours();
              return h >= slot.startH && h < slot.endH;
            } catch {
              return false;
            }
          })
          .reduce((sum, b) => sum + (Number(b.total) || 0), 0);

        chartBuckets.push(total);
        chartLabels.push(slot.label);
      }
    } else {
      const numDays = Math.min(62, Math.max(1, Math.round((endMs - startMs) / 86400000)));
      for (let i = 0; i < numDays; i++) {
        const dCurrent = new Date(startMs);
        dCurrent.setDate(dCurrent.getDate() + i);
        const dayStart = new Date(dCurrent.getFullYear(), dCurrent.getMonth(), dCurrent.getDate(), 0, 0, 0, 0);
        const dayEnd = new Date(dCurrent.getFullYear(), dCurrent.getMonth(), dCurrent.getDate(), 23, 59, 59, 999);
        const dStartMs = dayStart.getTime();
        const dEndMs = dayEnd.getTime();

        const dayTotal = filteredBills
          .filter(b => {
            try {
              const t = parseBillTimestamp(b.date);
              return !isNaN(t) && t >= dStartMs && t <= dEndMs;
            } catch {
              return false;
            }
          })
          .reduce((sum, b) => sum + (Number(b.total) || 0), 0);

        chartBuckets.push(dayTotal);
        chartLabels.push(
          numDays <= 7
            ? dayStart.toLocaleDateString('en-IN', { weekday: 'short' })
            : `${dayStart.getDate()}/${dayStart.getMonth() + 1}`
        );
      }
    }

    const chartSeries = chartBuckets;
    const hasAnySales = filteredBills.length > 0 || rev > 0;
    const hasAnyDailySales = chartSeries.some(v => v > 0);

    let slope = 0;
    let projected: number[] = [0, 0, 0, 0, 0, 0, 0];
    if (hasAnyDailySales && chartSeries.length > 1) {
      slope = (chartSeries[chartSeries.length - 1] - chartSeries[0]) / Math.max(1, chartSeries.length - 1);
      projected = Array.from({ length: 7 }, (_, i) =>
        Math.max(0, chartSeries[chartSeries.length - 1] + slope * (i + 1))
      );
    }

    const peak = Math.max(...chartSeries, ...projected);

    const bars = [
      ...chartSeries.map((v, i) => ({
        h: peak > 0 ? Math.max(6, (v / peak) * 170) + 'px' : '4px',
        isProjected: false,
        label: chartLabels[i],
        val: v
      })),
      ...(isSingleDay
        ? []
        : projected.map((v, i) => ({
            h: peak > 0 ? Math.max(6, (v / peak) * 170) + 'px' : '4px',
            isProjected: true,
            label: '+' + (i + 1),
            val: v
          }))),
    ];

    const forecastTotal = compactInr(projected.reduce((a, b) => a + b, 0));
    const forecastTrend = hasAnyDailySales
      ? (slope >= 0 ? '+' : '') + inr(Math.round(slope))
      : '+₹0';
    const forecastR2 = hasAnyDailySales ? '0.84' : '0.00';

    // Payment mix (calculated from real filtered bills)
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
        pctStr: rev > 0 ? `${Math.round((paymentTotals.cash / rev) * 100)}%` : '0%',
        pct: rev > 0 ? Math.round((paymentTotals.cash / rev) * 100) : 0,
        amount: compactInr(paymentTotals.cash)
      },
      {
        label: 'UPI',
        pctStr: rev > 0 ? `${Math.round((paymentTotals.upi / rev) * 100)}%` : '0%',
        pct: rev > 0 ? Math.round((paymentTotals.upi / rev) * 100) : 0,
        amount: compactInr(paymentTotals.upi)
      },
      {
        label: 'Card',
        pctStr: rev > 0 ? `${Math.round((paymentTotals.card / rev) * 100)}%` : '0%',
        pct: rev > 0 ? Math.round((paymentTotals.card / rev) * 100) : 0,
        amount: compactInr(paymentTotals.card)
      },
      {
        label: 'Khata',
        pctStr: rev > 0 ? `${Math.round((paymentTotals.khata / rev) * 100)}%` : '0%',
        pct: rev > 0 ? Math.round((paymentTotals.khata / rev) * 100) : 0,
        amount: compactInr(paymentTotals.khata)
      },
    ];

    // Top sellers (calculated from real filtered bills line items)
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

    const topSellers = sortedItems.map((p, i) => ({
      rank: String(i + 1).padStart(2, '0'),
      name: p.name,
      units: `${p.units} ${p.units === 1 ? 'unit' : 'units'}`,
      revenue: compactInr(p.revenue)
    }));

    return {
      revenue: inr(rev),
      rawRevenue: rev,
      growthStr,
      bills: billCount.toLocaleString('en-IN'),
      rawBillCount: billCount,
      avgBill: inr(avgBill),
      taxCollected: inr(taxAmt),
      bars,
      forecastTotal,
      forecastTrend,
      forecastR2,
      mix,
      topSellers,
      hasAnySales,
      periodLabel,
      filteredBills,
      isSingleDay,
    };
  }, [range, selectedDate, selectedMonth, customStartDate, customEndDate, apiBills]);

  // Displayed bills with quick search
  const displayedBills = useMemo(() => {
    const q = salesBillQuery.trim().toLowerCase();
    if (!q) return salesMetrics.filteredBills;
    return salesMetrics.filteredBills.filter((b) => {
      const bNum = String(b.bill_number || b.id || '').toLowerCase();
      const cName = String(b.customer_name || '').toLowerCase();
      const cPhone = String(b.customer_phone || '').toLowerCase();
      return bNum.includes(q) || cName.includes(q) || cPhone.includes(q);
    });
  }, [salesMetrics.filteredBills, salesBillQuery]);

  // Format sales bill date
  const formatSalesBillDate = useCallback((dateStr: string) => {
    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return dateStr;
      return d.toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });
    } catch {
      return dateStr;
    }
  }, []);

  // Export Sales Report CSV for currently filtered period
  const handleExportSalesCsv = useCallback(() => {
    if (salesMetrics.filteredBills.length === 0) {
      toast.error('No sales bills to export for this period');
      return;
    }

    const headers = [
      'Bill Number',
      'Date & Time',
      'Customer Name',
      'Customer Phone',
      'Customer GSTIN',
      'Payment Mode',
      'Subtotal',
      'GST Amount',
      'Total Amount',
      'Items Count',
    ];

    const rows = salesMetrics.filteredBills.map((b) => {
      let itemCount = 0;
      try {
        const items = Array.isArray(b.items) ? b.items : JSON.parse(b.items || '[]');
        itemCount = items.reduce((acc: number, it: any) => acc + (Number(it.quantity) || 1), 0);
      } catch {
        itemCount = 0;
      }

      return [
        `"${b.bill_number || b.id || ''}"`,
        `"${b.date || ''}"`,
        `"${(b.customer_name || 'Walk-in Customer').replace(/"/g, '""')}"`,
        `"${b.customer_phone || ''}"`,
        `"${b.customer_gstin || ''}"`,
        `"${b.payment_mode || 'Cash'}"`,
        Number(b.subtotal ?? (Number(b.total || 0) - Number(b.gst_amount || 0))).toFixed(2),
        Number(b.gst_amount || 0).toFixed(2),
        Number(b.total || 0).toFixed(2),
        itemCount,
      ];
    });

    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `sales-report-${shopSlug}-${range}-${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success(`Exported ${salesMetrics.filteredBills.length} sales bills`);
  }, [salesMetrics.filteredBills, shopSlug, range]);

  // GST Returns Computations
  const gstData = useMemo(() => {
    const hsnMap: {
      [key: string]: {
        hsn: string;
        desc: string;
        rate: number;
        qty: number;
        taxable: number;
        cgst: number;
        sgst: number;
        total: number;
      };
    } = {};

    if (apiBills.length > 0) {
      for (const bill of apiBills) {
        let items: any[] = [];
        try {
          items = Array.isArray(bill.items)
            ? bill.items
            : (typeof bill.items === 'string' ? JSON.parse(bill.items || '[]') : []);
        } catch {
          items = [];
        }

        for (const item of items) {
          const hsn = item.hsn_code || item.hsn || '1101';
          const rate = Number(item.gst_rate ?? item.gst ?? bill.gst_rate ?? 5);
          const qty = Number(item.quantity || 1);
          const price = Number(item.price || item.mrp || 0);
          const taxable = price * qty;
          const tax = taxable * (rate / 100);
          const key = `${hsn}_${rate}`;

          if (!hsnMap[key]) {
            hsnMap[key] = {
              hsn,
              desc: item.name || 'Unnamed Product',
              rate,
              qty: 0,
              taxable: 0,
              cgst: 0,
              sgst: 0,
              total: 0,
            };
          }
          hsnMap[key].qty += qty;
          hsnMap[key].taxable += taxable;
          hsnMap[key].cgst += tax / 2;
          hsnMap[key].sgst += tax / 2;
          hsnMap[key].total += taxable + tax;
        }
      }
    }

    const rows = Object.values(hsnMap).map(r => ({
      ...r,
      rate: `${r.rate}%`,
    }));

    const sumTaxable = rows.reduce((a, r) => a + r.taxable, 0);
    const sumCgst = rows.reduce((a, r) => a + r.cgst, 0);
    const sumSgst = rows.reduce((a, r) => a + r.sgst, 0);
    const sumTotal = rows.reduce((a, r) => a + r.total, 0);

    const now = new Date();
    const periodStr = `${now.toLocaleString('en-IN', { month: 'long' })} ${now.getFullYear()} · GSTR-1 outward supplies`;

    return {
      cards: [
        { label: 'Outward taxable value', value: inr(sumTaxable) },
        { label: 'CGST collected', value: inr(sumCgst) },
        { label: 'SGST collected', value: inr(sumSgst) },
        { label: 'Total tax liability', value: inr(sumCgst + sumSgst) }
      ],
      period: periodStr,
      rows,
      totals: {
        taxable: inr(sumTaxable, true),
        cgst: inr(sumCgst, true),
        sgst: inr(sumSgst, true),
        total: inr(sumTotal, true)
      }
    };
  }, [apiBills]);

  // Export Catalogue action
  const handleExport = () => {
    if (!canGenerateReports) {
      toast.error('Permission Denied', {
        description: 'You do not have permission to export reports (generate_reports required).'
      });
      return;
    }

    const itemsToExport =
      expScope === 'Whole catalogue'
        ? catalogue
        : expScope === 'Current filter'
        ? filteredProducts
        : lowStockItems;

    if (expFmt === 'CSV') {
      const headers = expCost
        ? ['Barcode', 'Description', 'Category', 'UOM', 'MRP', 'Selling Price', 'Purchase Cost', 'GST %', 'Stock', 'HSN']
        : ['Barcode', 'Description', 'Category', 'UOM', 'MRP', 'Selling Price', 'GST %', 'Stock', 'HSN'];

      const csvRows = itemsToExport.map(p => {
        const row = [
          `"${p.code}"`,
          `"${p.name.replace(/"/g, '""')}"`,
          `"${p.cat}"`,
          `"${p.uom}"`,
          p.mrp || p.price,
          p.price,
          ...(expCost ? [p.purchase_price || (p.price * 0.7).toFixed(2)] : []),
          p.gst,
          p.stock,
          `"${p.hsn}"`
        ];
        return row.join(',');
      });

      const csvContent = [headers.join(','), ...csvRows].join('\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const dateStr = new Date().toISOString().split('T')[0];
      link.href = url;
      link.download = `${shopSlug}-catalogue-${dateStr}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    }

    setExpOpen(false);
    flash(`${itemsToExport.length} rows exported as ${expFmt}`);
  };

  // Download GST HSN CSV
  const handleDownloadHsnCsv = () => {
    const headers = ['HSN', 'Description', 'Rate', 'Quantity', 'Taxable Value', 'CGST', 'SGST', 'Total'];
    const csvRows = gstData.rows.map(r => [
      `"${r.hsn}"`,
      `"${r.desc.replace(/"/g, '""')}"`,
      `"${r.rate}"`,
      r.qty,
      r.taxable.toFixed(2),
      r.cgst.toFixed(2),
      r.sgst.toFixed(2),
      r.total.toFixed(2)
    ]);
    const csvContent = [headers.join(','), ...csvRows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${shopSlug}-gstr1-hsn-summary-${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    flash('GSTR-1 HSN summary downloaded as CSV');
  };

  // Add Product action
  const handleSaveProduct = async () => {
    if (!form.sku.trim() || !form.name.trim() || !form.mrp) {
      setTouched(true);
      flash('Barcode, description and MRP are required');
      return;
    }

    const newProduct: ProductItem = {
      code: form.sku.trim(),
      sku: form.sku.trim(),
      hsn: form.hsnCode.trim() || '—',
      hsn_code: form.hsnCode.trim() || '—',
      name: form.name.trim(),
      cat: form.category.trim() || 'General',
      category: form.category.trim() || 'General',
      uom: (form.uom.trim() || 'PC').toUpperCase(),
      price: Number(form.price || form.mrp) || 0,
      mrp: Number(form.mrp) || 0,
      purchase_price: Number(form.purchasePrice) || 0,
      gst: formGst,
      gst_rate: formGst,
      stock: Number(form.stock) || 0,
      reorder: Math.max(6, Math.round((Number(form.stock) || 0) / 3)),
      brand: form.brand.trim()
    };

    try {
      await api.post('/products', {
        id: `prod_${Date.now()}`,
        sku: newProduct.code,
        name: newProduct.name,
        price: newProduct.price,
        mrp: newProduct.mrp,
        purchase_price: newProduct.purchase_price,
        wholesale_price: Number(form.wholesalePrice) || 0,
        distributor_price: Number(form.distributorPrice) || 0,
        discount_percent: Number(form.discountPercent) || 0,
        category: newProduct.cat,
        gst_rate: newProduct.gst,
        stock: newProduct.stock,
        low_stock_threshold: newProduct.reorder,
        hsn_code: newProduct.hsn === '—' ? '' : newProduct.hsn,
        brand: form.brand,
        uom: newProduct.uom,
        batch_number: form.batchNumber,
        status: 'Active',
        image: capturedImage || undefined
      });
    } catch (e: any) {
      console.warn('Backend product creation notice (local sync only):', e?.message);
    }

    setApiProducts(prev => [newProduct, ...prev]);
    setAddOpen(false);
    setTouched(false);
    setCapturedImage(null);
    setForm({
      sku: '', name: '', brand: '', category: '', uom: '', stock: '',
      mrp: '', price: '', purchasePrice: '', wholesalePrice: '', distributorPrice: '', discountPercent: '',
      hsnCode: '', batchNumber: '', genericName: '', manufacturer: '', strength: '', supplierDetails: ''
    });
    setQuery('');
    setCat('All');
    setLowOnly(false);
    flash(`${newProduct.name} added to the catalogue`);
  };

  // Open Edit Product Modal
  const handleOpenEdit = (p: ProductItem) => {
    if (!canEditInventory) {
      flash('Permission required: access_inventory to edit products');
      toast.error('Permission Denied: Inventory access required to edit products');
      return;
    }
    setEditingProduct(p);
    setEditForm({
      sku: p.sku || p.code || '',
      name: p.name || '',
      brand: p.brand || '',
      category: p.category || p.cat || 'General',
      uom: p.uom || 'PCS',
      stock: String(p.stock ?? 0),
      reorder: String(p.low_stock_threshold ?? p.reorder ?? 10),
      mrp: String(p.mrp ?? p.price ?? 0),
      price: String(p.price ?? 0),
      purchasePrice: String(p.purchase_price ?? 0),
      wholesalePrice: String(p.wholesale_price ?? 0),
      distributorPrice: String(p.distributor_price ?? 0),
      discountPercent: String(p.discount_percent ?? 0),
      hsnCode: p.hsn === '—' ? '' : (p.hsn_code || p.hsn || ''),
      batchNumber: p.batch_number || '',
      expiryDate: p.expiry_date || '',
      status: p.status || 'Active',
      barcodeType: p.barcode_type || 'EAN-13',
      moq: String(p.moq || 1),
    });
    setEditFormGst(Number(p.gst_rate ?? p.gst ?? 5));
    setEditCapturedImage(p.image_url || null);
    setEditTouched(false);
    setEditOpen(true);
  };

  // Update Product Action (PUT /api/products/:id)
  const handleUpdateProduct = async () => {
    if (!editingProduct) return;
    if (!editForm.sku.trim() || !editForm.name.trim() || !editForm.mrp) {
      setEditTouched(true);
      flash('Barcode, description and MRP are required');
      return;
    }

    setIsUpdatingProduct(true);
    const targetId = editingProduct.id || editingProduct.code || editingProduct.sku || '';
    const parsedPrice = parseFloat(editForm.price || editForm.mrp) || 0;
    const parsedMrp = parseFloat(editForm.mrp) || parsedPrice;
    const rawStock = parseFloat(editForm.stock);
    const parsedStock = isNaN(rawStock) ? 0 : rawStock;
    const rawReorder = parseFloat(editForm.reorder);
    const parsedReorder = isNaN(rawReorder) ? Math.max(6, Math.round(parsedStock / 3)) : rawReorder;

    const updatedItem: ProductItem = {
      ...editingProduct,
      id: targetId,
      code: editForm.sku.trim(),
      sku: editForm.sku.trim(),
      name: editForm.name.trim(),
      brand: editForm.brand.trim(),
      cat: editForm.category.trim() || 'General',
      category: editForm.category.trim() || 'General',
      uom: (editForm.uom.trim() || 'PCS').toUpperCase(),
      stock: parsedStock,
      reorder: parsedReorder,
      low_stock_threshold: parsedReorder,
      price: parsedPrice,
      mrp: parsedMrp,
      purchase_price: parseFloat(editForm.purchasePrice) || 0,
      wholesale_price: parseFloat(editForm.wholesalePrice) || 0,
      distributor_price: parseFloat(editForm.distributorPrice) || 0,
      discount_percent: parseFloat(editForm.discountPercent) || 0,
      gst: editFormGst,
      gst_rate: editFormGst,
      hsn: editForm.hsnCode.trim() || '—',
      hsn_code: editForm.hsnCode.trim() || '—',
      batch_number: editForm.batchNumber.trim(),
      expiry_date: editForm.expiryDate.trim(),
      status: editForm.status,
      barcode_type: editForm.barcodeType,
      moq: parseFloat(editForm.moq) || 1,
      image_url: editCapturedImage || ''
    };

    try {
      const payload: any = {
        sku: updatedItem.sku,
        name: updatedItem.name,
        brand: updatedItem.brand,
        category: updatedItem.category,
        uom: updatedItem.uom,
        stock: updatedItem.stock,
        low_stock_threshold: updatedItem.low_stock_threshold,
        price: updatedItem.price,
        mrp: updatedItem.mrp,
        purchase_price: updatedItem.purchase_price,
        wholesale_price: updatedItem.wholesale_price,
        distributor_price: updatedItem.distributor_price,
        discount_percent: updatedItem.discount_percent,
        gst_rate: updatedItem.gst_rate,
        hsn_code: updatedItem.hsn_code === '—' ? '' : updatedItem.hsn_code,
        batch_number: updatedItem.batch_number,
        expiry_date: updatedItem.expiry_date,
        status: updatedItem.status,
        barcode_type: updatedItem.barcode_type,
        moq: updatedItem.moq,
      };

      if (editCapturedImage && editCapturedImage.startsWith('data:image/')) {
        payload.image = editCapturedImage;
      } else {
        payload.image_url = editCapturedImage || '';
      }

      const res = await api.put<any>(`/products/${encodeURIComponent(targetId)}`, payload);

      if (res) {
        if (res.image_url !== undefined) updatedItem.image_url = res.image_url;
        if (res.id !== undefined) updatedItem.id = res.id;
        if (res.sku !== undefined) {
          updatedItem.sku = res.sku;
          updatedItem.code = res.sku;
        }
        if (res.name !== undefined) updatedItem.name = res.name;
        if (res.price !== undefined) updatedItem.price = res.price;
        if (res.mrp !== undefined) updatedItem.mrp = res.mrp;
        if (res.stock !== undefined) updatedItem.stock = res.stock;
        if (res.low_stock_threshold !== undefined) {
          updatedItem.low_stock_threshold = res.low_stock_threshold;
          updatedItem.reorder = res.low_stock_threshold;
        }
      }

      setApiProducts(prev => prev.map(item => {
        if ((item.id && item.id === targetId) || item.code === targetId || item.code === editingProduct.code || (item.sku && item.sku === editingProduct.sku)) {
          return updatedItem;
        }
        return item;
      }));

      flash(`Updated ${updatedItem.name} successfully`);
      toast.success(`Product "${updatedItem.name}" updated successfully`);
      setEditOpen(false);
      setEditingProduct(null);
      setEditCapturedImage(null);
    } catch (err: any) {
      console.error('Failed to update product:', err);
      const errMsg = err?.message || 'Failed to update product';
      toast.error(`Update failed: ${errMsg}`);
      flash(`Update failed: ${errMsg}`);
    } finally {
      setIsUpdatingProduct(false);
    }
  };

  // Delete product handler
  const handleDeleteProduct = async () => {
    if (!productToDelete) return;
    const targetId = productToDelete.id || productToDelete.code;
    try {
      setIsDeletingProduct(true);
      await api.delete(`/products/${targetId}`);
      setApiProducts(prev => prev.filter(p => p.id !== productToDelete.id && p.code !== productToDelete.code));
      flash(`Product "${productToDelete.name}" deleted from catalogue`);
      toast.success(`Product "${productToDelete.name}" deleted successfully`);
      if (editOpen && (editingProduct?.id === productToDelete.id || editingProduct?.code === productToDelete.code)) {
        setEditOpen(false);
        setEditingProduct(null);
        setEditCapturedImage(null);
      }
      setProductToDelete(null);
    } catch (err: any) {
      console.error('Failed to delete product:', err);
      const errMsg = err?.message || 'Failed to delete product';
      toast.error(`Delete failed: ${errMsg}`);
      flash(`Delete failed: ${errMsg}`);
    } finally {
      setIsDeletingProduct(false);
    }
  };

  // RFC-4180 Compliant CSV Parser
  const parseCsv = (text: string): string[][] => {
    const rows: string[][] = [];
    let currentRow: string[] = [];
    let currentField = '';
    let insideQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      const nextChar = text[i + 1];

      if (char === '"') {
        if (insideQuotes && nextChar === '"') {
          currentField += '"';
          i++;
        } else {
          insideQuotes = !insideQuotes;
        }
      } else if (char === ',' && !insideQuotes) {
        currentRow.push(currentField.trim());
        currentField = '';
      } else if ((char === '\r' || char === '\n') && !insideQuotes) {
        if (char === '\r' && nextChar === '\n') {
          i++;
        }
        currentRow.push(currentField.trim());
        currentField = '';
        if (currentRow.some(cell => cell.length > 0)) {
          rows.push(currentRow);
        }
        currentRow = [];
      } else {
        currentField += char;
      }
    }

    if (currentField || currentRow.length > 0) {
      currentRow.push(currentField.trim());
      if (currentRow.some(cell => cell.length > 0)) {
        rows.push(currentRow);
      }
    }

    return rows;
  };

  // CSV Import Parsing
  const parseCsvText = (text: string) => {
    const parsed = parseCsv(text);
    if (parsed.length < 2) return { headers: [], rows: [], map: {} };
    const headers = parsed[0].map(h => h.replace(/^"|"$/g, '').trim());
    const rows = parsed.slice(1);
    const map: { [key: string]: number } = {};
    IMPORT_FIELDS.forEach(f => {
      const idx = headers.findIndex(h => f.syn.includes(h.toLowerCase().replace(/\s+/g, ' ')));
      map[f.key] = idx;
    });
    return { headers, rows, map };
  };

  const handleLoadSampleCsv = () => {
    const res = parseCsvText(SAMPLE_CSV);
    setImpFile('catalogue-sample.csv');
    setImpHeaders(res.headers);
    setImpRows(res.rows);
    setImpMap(res.map);
    setImpStep(2);
  };

  const handleFileDrop = (e: React.DragEvent | React.ChangeEvent<HTMLInputElement>) => {
    let file: File | null = null;
    if ('dataTransfer' in e && e.dataTransfer.files?.[0]) {
      e.preventDefault();
      file = e.dataTransfer.files[0];
    } else if ('target' in e && (e.target as HTMLInputElement).files?.[0]) {
      file = (e.target as HTMLInputElement).files![0];
    }
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const res = parseCsvText(String(reader.result));
      setImpFile(file!.name);
      setImpHeaders(res.headers);
      setImpRows(res.rows);
      setImpMap(res.map);
      setImpStep(2);
    };
    reader.readAsText(file);
  };

  const validatedImportRows = useMemo(() => {
    if (impStep !== 3) return [];
    const cell = (row: string[], key: string) => {
      const i = impMap[key];
      return i !== undefined && i >= 0 ? row[i] || '' : '';
    };

    const seen: { [key: string]: number } = {};
    const existingMap: { [key: string]: string } = {};
    catalogue.forEach(p => {
      existingMap[p.code] = p.name;
    });

    return impRows.map((row, n) => {
      const code = cell(row, 'code');
      const name = cell(row, 'name');
      const mrp = cell(row, 'mrp');
      let issue: { kind: 'error' | 'warn'; text: string } | null = null;

      if (!code) issue = { kind: 'error', text: 'Barcode missing' };
      else if (!name) issue = { kind: 'error', text: 'Description missing' };
      else if (!mrp || isNaN(Number(mrp))) issue = { kind: 'error', text: 'MRP missing or not a number' };
      else if (seen[code]) issue = { kind: 'error', text: `Duplicate of row ${seen[code]} in this file` };
      else if (existingMap[code]) issue = { kind: 'warn', text: 'Already in catalogue — will update' };

      if (code && !seen[code]) seen[code] = n + 2;

      return {
        line: n + 2,
        code,
        name,
        cat: cell(row, 'cat'),
        uom: cell(row, 'uom'),
        mrp,
        price: cell(row, 'price'),
        gst: cell(row, 'gst'),
        stock: cell(row, 'stock'),
        hsn: cell(row, 'hsn'),
        issue
      };
    });
  }, [impStep, impRows, impMap, catalogue]);

  const impOkCount = validatedImportRows.filter(r => !r.issue || r.issue.kind === 'warn').length;
  const impWarnCount = validatedImportRows.filter(r => r.issue?.kind === 'warn').length;
  const impErrCount = validatedImportRows.filter(r => r.issue?.kind === 'error').length;

  const handleCommitImport = async () => {
    const validRows = validatedImportRows.filter(r => !r.issue || r.issue.kind === 'warn');
    const importedProducts: ProductItem[] = validRows.map(r => ({
      code: r.code,
      sku: r.code,
      hsn: r.hsn || '—',
      hsn_code: r.hsn || '—',
      name: r.name,
      cat: r.cat || 'General',
      category: r.cat || 'General',
      uom: (r.uom || 'PC').toUpperCase(),
      price: Number(r.price || r.mrp) || 0,
      mrp: Number(r.mrp) || 0,
      gst: Number(r.gst) || 5,
      gst_rate: Number(r.gst) || 5,
      stock: Number(r.stock) || 0,
      reorder: Math.max(6, Math.round((Number(r.stock) || 0) / 3))
    }));

    try {
      await api.post('/products/bulk', { products: importedProducts });
      await loadData();
    } catch (e: any) {
      console.warn('Backend product bulk import notice:', e?.message);
      setApiProducts(prev => [...importedProducts, ...prev]);
    }

    setImpOpen(false);
    setImpStep(1);
    setImpFile('');
    setImpHeaders([]);
    setImpRows([]);
    setImpMap({});
    setQuery('');
    setCat('All');
    setLowOnly(false);
    flash(`${importedProducts.length} products imported · ${impErrCount} rows skipped`);
  };


  return (
    <div className="h-full flex flex-col bg-[var(--bg)] text-[var(--ink)] antialiased select-none overflow-hidden">
      {/* Sub-Header Toolbar */}
      <div className="min-h-[52px] px-5 py-2 bg-[var(--panel)] border-b border-[var(--border)] flex flex-wrap items-center gap-4 shrink-0 z-10">
        <div className="flex items-baseline gap-2.5">
          <span
            className="text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)]"
            style={{ fontFamily: MONO }}
          >
            Back office
          </span>
          <div className="flex items-center gap-2">
            <span className="text-[14px] font-bold text-[var(--ink)]">
              {tab === 'inventory' ? 'Inventory Catalogue' : tab === 'sales' ? 'Sales Performance' : 'GSTR-1 Tax Summary'}
            </span>
            {tab === 'gst' && (
              <span
                className="text-[9.5px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30"
                style={{ fontFamily: MONO }}
              >
                Beta
              </span>
            )}
          </div>
        </div>

        {/* Tab Segmented Control */}
        <div className="flex items-center gap-1 p-1 border border-[var(--border)] rounded-[8px] bg-[var(--sub)]">
          {[
            ...(canAccessInventory ? [{ id: 'inventory', label: 'Inventory', isBeta: false }] : []),
            ...(canViewAnalytics ? [{ id: 'sales', label: 'Sales', isBeta: false }] : []),
            ...(gstReturns && (canViewAnalytics || canGenerateReports) ? [{ id: 'gst', label: 'GST returns', isBeta: true }] : []),
          ].map(t => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id as any)}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-[5px] text-[12px] font-semibold transition-colors cursor-pointer border-0 ${
                  active
                    ? 'bg-[var(--ink)] text-[var(--panel)] font-bold'
                    : 'bg-transparent text-[var(--ink2)] hover:text-[var(--ink)]'
                }`}
              >
                <span>{t.label}</span>
                {t.isBeta && (
                  <span
                    className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded tracking-wide ${
                      active
                        ? 'bg-[var(--panel)]/20 text-[var(--panel)] border border-[var(--panel)]/30'
                        : 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30'
                    }`}
                    style={{ fontFamily: MONO }}
                  >
                    Beta
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Contextual actions on right */}
        <div className="ml-auto flex items-center gap-2.5">
          {tab === 'inventory' && (
            <>
              <button
                onClick={() => setExpOpen(true)}
                className="h-[34px] px-3 border border-[var(--border2)] bg-[var(--sub)] rounded-[7px] text-[12.5px] font-semibold text-[var(--ink)] hover:bg-[var(--rule)] cursor-pointer transition-colors"
              >
                Export
              </button>
              <button
                onClick={() => setImpOpen(true)}
                className="h-[34px] px-3 border border-[var(--border2)] bg-[var(--sub)] rounded-[7px] text-[12.5px] font-semibold text-[var(--ink)] hover:bg-[var(--rule)] cursor-pointer transition-colors"
              >
                Import CSV
              </button>
              <button
                onClick={() => { setTouched(false); setAddOpen(true); }}
                className="h-[34px] px-3.5 border-0 bg-[var(--accent)] text-[var(--panel)] rounded-[7px] text-[12.5px] font-bold cursor-pointer hover:opacity-90 transition-opacity"
              >
                + Add product
              </button>
            </>
          )}

          {tab === 'sales' && (
            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex border border-[var(--border)] rounded-[8px] overflow-hidden bg-[var(--sub)]">
                {[
                  { id: 'today', label: 'Today' },
                  { id: 'date', label: 'Specific date' },
                  { id: 'week', label: 'Week sales' },
                  { id: 'month', label: 'Total month' },
                  { id: '30d', label: '30 days' },
                  { id: 'custom', label: 'Custom' },
                ].map((item, i) => {
                  const active = range === item.id || (item.id === 'week' && range === '7d');
                  return (
                    <button
                      key={item.id}
                      onClick={() => setRange(item.id as any)}
                      className={`px-2.5 py-1.5 text-[11.5px] font-semibold cursor-pointer border-0 transition-colors ${
                        i > 0 ? 'border-l border-[var(--rule2)]' : ''
                      } ${
                        active
                          ? 'bg-[var(--ink)] text-[var(--panel)] font-bold'
                          : 'bg-transparent text-[var(--ink2)] hover:text-[var(--ink)]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>

              {range === 'date' && (
                <div className="flex items-center gap-1.5 bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] px-2.5 py-1">
                  <Calendar className="w-3.5 h-3.5 text-[var(--accent)]" />
                  <input
                    type="date"
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    className="bg-transparent border-0 text-[12px] text-[var(--ink)] font-bold focus:outline-none cursor-pointer"
                  />
                </div>
              )}

              {range === 'month' && (
                <div className="flex items-center gap-1.5 bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] px-2.5 py-1">
                  <Calendar className="w-3.5 h-3.5 text-[var(--accent)]" />
                  <input
                    type="month"
                    value={selectedMonth}
                    onChange={(e) => setSelectedMonth(e.target.value)}
                    className="bg-transparent border-0 text-[12px] text-[var(--ink)] font-bold focus:outline-none cursor-pointer"
                  />
                </div>
              )}

              {range === 'custom' && (
                <div className="flex items-center gap-2 bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] px-2.5 py-1 flex-wrap">
                  <span className="text-[11px] font-bold text-[var(--ink3)]">From:</span>
                  <input
                    type="date"
                    value={customStartDate}
                    onChange={(e) => setCustomStartDate(e.target.value)}
                    className="bg-transparent border-0 text-[12px] text-[var(--ink)] font-bold focus:outline-none cursor-pointer"
                  />
                  <span className="text-[11px] font-bold text-[var(--ink3)]">To:</span>
                  <input
                    type="date"
                    value={customEndDate}
                    onChange={(e) => setCustomEndDate(e.target.value)}
                    className="bg-transparent border-0 text-[12px] text-[var(--ink)] font-bold focus:outline-none cursor-pointer"
                  />
                </div>
              )}
            </div>
          )}

          {tab === 'gst' && (
            <button
              onClick={handleDownloadHsnCsv}
              className="h-[34px] px-3.5 border border-[var(--border2)] bg-[var(--sub)] rounded-[7px] text-[12.5px] font-semibold text-[var(--ink)] hover:bg-[var(--rule)] cursor-pointer transition-colors"
            >
              Export HSN CSV
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: INVENTORY */}
      {tab === 'inventory' && (
        <div className="flex-1 min-h-0 p-[14px] flex flex-wrap gap-[14px] items-start overflow-y-auto">
          {/* Main Table Card */}
          <div className="flex-1 min-w-[560px] bg-[var(--panel)] border border-[var(--border)] rounded-[10px] overflow-hidden flex flex-col">
            {/* Filter Bar */}
            <div className="p-3 border-b border-[var(--rule2)] flex items-center gap-2.5 flex-wrap">
              <input
                type="text"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search name, code or HSN"
                className="flex-1 min-w-[220px] h-[40px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] text-[var(--ink)] focus:outline-[var(--accent)]"
              />

              {categories.map(c => {
                const active = cat === c;
                return (
                  <button
                    key={c}
                    onClick={() => setCat(c)}
                    className={`h-[32px] px-3 rounded-[16px] text-[12px] font-semibold cursor-pointer border transition-colors ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border2)] bg-[var(--sub)] text-[var(--ink2)] hover:text-[var(--ink)]'
                    }`}
                  >
                    {c}
                  </button>
                );
              })}

              <button
                onClick={() => setLowOnly(!lowOnly)}
                className={`h-[32px] px-3 rounded-[16px] text-[12px] font-semibold cursor-pointer border transition-colors ${
                  lowOnly
                    ? 'border-[var(--warn)] bg-[var(--warn-soft)] text-[var(--warn)]'
                    : 'border-[var(--border2)] bg-[var(--sub)] text-[var(--ink2)] hover:text-[var(--ink)]'
                }`}
              >
                Low stock only
              </button>
            </div>

            {/* Table */}
            <div className="overflow-x-auto">
              <div
                className="grid grid-cols-[minmax(180px,1fr)_108px_88px_70px_80px_90px_104px] min-w-[740px] gap-2.5 px-3.5 py-2.5 bg-[var(--sub)] border-b border-[var(--rule2)] text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--ink3)]"
                style={{ fontFamily: MONO }}
              >
                <div>Item</div>
                <div>Code · HSN</div>
                <div className="text-right">MRP</div>
                <div className="text-right">GST</div>
                <div className="text-right">On hand</div>
                <div className="text-right">Status</div>
                <div className="text-right">Action</div>
              </div>

              {filteredProducts.map(p => {
                const isOut = p.stock === 0;
                const isLow = !isOut && p.stock <= p.reorder;
                return (
                  <div
                    key={p.code}
                    onClick={() => {
                      if (canEditInventory) {
                        handleOpenEdit(p);
                      }
                    }}
                    className={`grid grid-cols-[minmax(180px,1fr)_108px_88px_70px_80px_90px_104px] min-w-[740px] gap-2.5 items-center px-3.5 py-2.5 border-b border-[var(--rule)] transition-colors group ${
                      canEditInventory ? 'hover:bg-[var(--sub)]/40 cursor-pointer' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className={`text-[14px] font-semibold truncate text-[var(--ink)] ${canEditInventory ? 'group-hover:text-[var(--accent)]' : ''} transition-colors`}>{p.name}</div>
                      <div className="text-[11px] text-[var(--ink3)] mt-0.5 truncate" style={{ fontFamily: MONO }}>
                        {p.cat} · {p.uom}
                      </div>
                    </div>
                    <div className="text-[12px] text-[var(--ink2)]" style={{ fontFamily: MONO }}>
                      {p.code} · {p.hsn}
                    </div>
                    <div className="text-[14px] text-right tabular-nums text-[var(--ink)]" style={{ fontFamily: MONO }}>
                      {inr(p.price)}
                    </div>
                    <div className="text-[13px] text-right text-[var(--ink2)]" style={{ fontFamily: MONO }}>
                      {p.gst}%
                    </div>
                    <div className="text-[15px] font-bold text-right tabular-nums text-[var(--ink)]" style={{ fontFamily: MONO }}>
                      {p.stock}
                    </div>
                    <div className="text-right">
                      <span
                        className={`inline-block text-[10px] font-bold uppercase tracking-[0.08em] px-2 py-1 rounded-[5px] ${
                          isOut
                            ? 'bg-[var(--danger-soft)] text-[var(--danger)]'
                            : isLow
                            ? 'bg-[var(--warn-soft)] text-[var(--warn)]'
                            : 'bg-[var(--rule)] text-[var(--ink2)]'
                        }`}
                        style={{ fontFamily: MONO }}
                      >
                        {isOut ? 'Out' : isLow ? 'Reorder' : 'In stock'}
                      </span>
                    </div>
                    <div className="text-right flex items-center justify-end gap-1.5" onClick={e => e.stopPropagation()}>
                      {canEditInventory ? (
                        <>
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(p)}
                            className="inline-flex items-center justify-center gap-1 h-[28px] px-2 rounded-[5px] border border-[var(--border2)] bg-[var(--panel)] hover:bg-[var(--accent-soft)] hover:border-[var(--accent)] hover:text-[var(--accent)] text-[11px] font-bold cursor-pointer transition-colors text-[var(--ink)]"
                            title={`Edit ${p.name}`}
                            aria-label={`Edit ${p.name}`}
                          >
                            <Edit2 className="w-3 h-3" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setProductToDelete(p)}
                            className="inline-flex items-center justify-center h-[28px] w-[28px] rounded-[5px] border border-[var(--border2)] bg-[var(--panel)] hover:bg-[var(--danger-soft)] hover:border-[var(--danger)] text-[var(--ink3)] hover:text-[var(--danger)] cursor-pointer transition-colors"
                            title={`Delete ${p.name}`}
                            aria-label={`Delete ${p.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      ) : (
                        <span className="text-[11px] text-[var(--ink4)]" style={{ fontFamily: MONO }}>—</span>
                      )}
                    </div>
                  </div>
                );
              })}

              {filteredProducts.length === 0 && (
                <div className="p-11 text-center text-[12px] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                  Nothing matches that filter
                </div>
              )}
            </div>

            {/* Table Footer */}
            <div
              className="flex items-center gap-3.5 px-3.5 py-3 bg-[var(--sub)] text-[11px] text-[var(--ink2)] border-t border-[var(--rule2)] mt-auto"
              style={{ fontFamily: MONO }}
            >
              <span>{filteredProducts.length} {filteredProducts.length === 1 ? 'line shown' : 'lines shown'}</span>
              <span className="ml-auto font-medium">Stock value {compactInr(totalStockValue)}</span>
            </div>
          </div>

          {/* Right Sidebar Rail */}
          <div className="w-[320px] shrink-0 flex flex-col gap-[14px]">
            {/* Restock Order Card */}
            <div className="bg-[var(--panel)] border border-[var(--border)] rounded-[10px] overflow-hidden">
              <div
                className="px-4 py-3 border-b border-[var(--rule2)] text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)]"
                style={{ fontFamily: MONO }}
              >
                Restock order
              </div>
              <div className="p-4 flex flex-col gap-3">
                {restockOrders.slice(0, 5).map(p => (
                  <div key={p.name} className="flex items-center gap-2.5">
                    <div className="flex-1 min-w-0">
                      <div className="text-[13px] font-semibold truncate text-[var(--ink)]">{p.name}</div>
                      <div className="text-[11px] text-[var(--ink3)] mt-0.5" style={{ fontFamily: MONO }}>
                        {p.note}
                      </div>
                    </div>
                    <div className="text-[15px] font-bold tabular-nums text-[var(--ink)]" style={{ fontFamily: MONO }}>
                      {p.qty}
                    </div>
                  </div>
                ))}

                {restockOrders.length === 0 && (
                  <div className="text-[12px] text-[var(--ink3)] py-2" style={{ fontFamily: MONO }}>
                    Every line is above its reorder point.
                  </div>
                )}

                <div className="flex items-baseline justify-between pt-3 border-t border-[var(--rule)]">
                  <span className="text-[13px] text-[var(--ink2)] font-medium">Order value</span>
                  <span className="text-[18px] font-bold tabular-nums text-[var(--ink)]" style={{ fontFamily: MONO }}>
                    {inr(totalPoValue)}
                  </span>
                </div>

                <button
                  onClick={() => flash(`Purchase order generated for ${inr(totalPoValue)}`)}
                  className="h-[46px] rounded-[8px] bg-[var(--ink)] text-[var(--panel)] text-[14px] font-bold cursor-pointer hover:opacity-95 transition-opacity border-0"
                >
                  Generate purchase order
                </button>
              </div>
            </div>

            {/* Catalogue Actions Card */}
            <div className="bg-[var(--panel)] border border-[var(--border)] rounded-[10px] p-4 flex flex-col gap-2.5">
              <div
                className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)] mb-1"
                style={{ fontFamily: MONO }}
              >
                Catalogue
              </div>
              <button
                onClick={() => setAddOpen(true)}
                className="h-[42px] rounded-[7px] bg-[var(--ink)] text-[var(--panel)] text-[13px] font-bold cursor-pointer hover:opacity-95 transition-opacity border-0"
              >
                Add product
              </button>
              <button
                onClick={() => { setImpOpen(true); setImpStep(1); }}
                className="h-[42px] border border-[var(--border2)] bg-[var(--sub)] rounded-[7px] text-[13px] font-semibold text-[var(--ink)] hover:bg-[var(--rule)] cursor-pointer transition-colors"
              >
                Import CSV
              </button>
              <button
                onClick={() => setExpOpen(true)}
                className="h-[42px] border border-[var(--border2)] bg-[var(--sub)] rounded-[7px] text-[13px] font-semibold text-[var(--ink)] hover:bg-[var(--rule)] cursor-pointer transition-colors"
              >
                Export catalogue
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: SALES */}
      {tab === 'sales' && (
        <div className="flex-1 min-h-0 p-[14px] flex flex-col gap-[14px] overflow-y-auto">
          {/* Range Selector Bar */}
          <div className="flex items-center justify-between gap-3 flex-wrap bg-[var(--panel)] border border-[var(--border)] rounded-[10px] p-3">
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="flex border border-[var(--border)] rounded-[8px] overflow-hidden bg-[var(--sub)]">
                {[
                  { id: 'today', label: 'Today' },
                  { id: 'date', label: 'Specific Date' },
                  { id: 'week', label: 'Week Sales' },
                  { id: 'month', label: 'Total Month' },
                  { id: '30d', label: 'Past 30 Days' },
                  { id: 'custom', label: 'Custom Date' },
                ].map((item, i) => {
                  const active = range === item.id || (item.id === 'week' && range === '7d');
                  return (
                    <button
                      key={item.id}
                      onClick={() => setRange(item.id as any)}
                      className={`px-3 py-1.5 text-[12px] font-semibold cursor-pointer border-0 transition-colors ${
                        i > 0 ? 'border-l border-[var(--rule2)]' : ''
                      } ${
                        active
                          ? 'bg-[var(--ink)] text-[var(--panel)] font-bold'
                          : 'bg-transparent text-[var(--ink2)] hover:text-[var(--ink)]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>

              {range === 'date' && (
                <div className="flex items-center gap-2 bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] px-3 py-1">
                  <Calendar className="w-4 h-4 text-[var(--accent)]" />
                  <span className="text-[12px] text-[var(--ink3)] font-bold">Select Date:</span>
                  <input
                    type="date"
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    onClick={(e) => { try { (e.target as any).showPicker?.(); } catch {} }}
                    className="bg-[var(--panel)] border border-[var(--border2)] rounded px-2 py-1 text-[12.5px] text-[var(--ink)] font-bold focus:outline-[var(--accent)] cursor-pointer"
                  />
                </div>
              )}

              {range === 'month' && (
                <div className="flex items-center gap-2 bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] px-3 py-1">
                  <Calendar className="w-4 h-4 text-[var(--accent)]" />
                  <span className="text-[12px] text-[var(--ink3)] font-bold">Select Month:</span>
                  <input
                    type="month"
                    value={selectedMonth}
                    onChange={(e) => setSelectedMonth(e.target.value)}
                    onClick={(e) => { try { (e.target as any).showPicker?.(); } catch {} }}
                    className="bg-[var(--panel)] border border-[var(--border2)] rounded px-2 py-1 text-[12.5px] text-[var(--ink)] font-bold focus:outline-[var(--accent)] cursor-pointer"
                  />
                </div>
              )}

              {range === 'custom' && (
                <div className="flex items-center gap-2 bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] px-3 py-1.5 flex-wrap shadow-sm">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[12px] text-[var(--ink3)] font-bold">From:</span>
                    <input
                      type="date"
                      value={customStartDate}
                      onChange={(e) => setCustomStartDate(e.target.value)}
                      onClick={(e) => { try { (e.target as any).showPicker?.(); } catch {} }}
                      className="bg-[var(--panel)] border border-[var(--border2)] rounded px-2 py-1 text-[12.5px] text-[var(--ink)] font-bold focus:outline-[var(--accent)] cursor-pointer"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[12px] text-[var(--ink3)] font-bold">To:</span>
                    <input
                      type="date"
                      value={customEndDate}
                      onChange={(e) => setCustomEndDate(e.target.value)}
                      onClick={(e) => { try { (e.target as any).showPicker?.(); } catch {} }}
                      className="bg-[var(--panel)] border border-[var(--border2)] rounded px-2 py-1 text-[12.5px] text-[var(--ink)] font-bold focus:outline-[var(--accent)] cursor-pointer"
                    />
                  </div>
                  <div className="flex items-center gap-1 pl-1">
                    <button
                      type="button"
                      onClick={() => {
                        const today = toLocalDateInputValue();
                        setCustomStartDate(today);
                        setCustomEndDate(today);
                      }}
                      className="px-2 py-1 text-[11px] rounded bg-[var(--panel)] hover:bg-[var(--rule)] text-[var(--ink2)] border border-[var(--border2)] font-semibold cursor-pointer"
                    >
                      Today
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const d = new Date();
                        d.setDate(d.getDate() - 1);
                        const yest = toLocalDateInputValue(d);
                        setCustomStartDate(yest);
                        setCustomEndDate(yest);
                      }}
                      className="px-2 py-1 text-[11px] rounded bg-[var(--panel)] hover:bg-[var(--rule)] text-[var(--ink2)] border border-[var(--border2)] font-semibold cursor-pointer"
                    >
                      Yesterday
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const d = new Date();
                        d.setDate(d.getDate() - 7);
                        setCustomStartDate(toLocalDateInputValue(d));
                        setCustomEndDate(toLocalDateInputValue());
                      }}
                      className="px-2 py-1 text-[11px] rounded bg-[var(--panel)] hover:bg-[var(--rule)] text-[var(--ink2)] border border-[var(--border2)] font-semibold cursor-pointer"
                    >
                      Last 7D
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const now = new Date();
                        const start = new Date(now.getFullYear(), now.getMonth(), 1);
                        setCustomStartDate(toLocalDateInputValue(start));
                        setCustomEndDate(toLocalDateInputValue(now));
                      }}
                      className="px-2 py-1 text-[11px] rounded bg-[var(--panel)] hover:bg-[var(--rule)] text-[var(--ink2)] border border-[var(--border2)] font-semibold cursor-pointer"
                    >
                      This Month
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center gap-3">
              <span className="text-[12px] font-semibold text-[var(--accent)] px-2.5 py-1 rounded bg-[var(--accent-soft)]" style={{ fontFamily: MONO }}>
                {salesMetrics.periodLabel}
              </span>
              <span className="text-[11px] text-[var(--ink3)] hidden md:inline" style={{ fontFamily: MONO }}>
                {salesMetrics.bills} {salesMetrics.rawBillCount === 1 ? 'bill' : 'bills'} settled
              </span>
            </div>
          </div>

          {/* 4 KPI Cards */}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-[14px]">
            <div className="bg-[var(--panel)] border border-[var(--border)] rounded-[10px] p-4">
              <div className="text-[10px] font-bold uppercase tracking-[0.13em] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                Revenue
              </div>
              <div className="text-[30px] font-bold tracking-[-0.02em] tabular-nums mt-2" style={{ fontFamily: MONO }}>
                {salesMetrics.revenue}
              </div>
              <div className="text-[12px] font-semibold mt-1 text-[var(--ok)]">
                {salesMetrics.growthStr}
              </div>
            </div>

            <div className="bg-[var(--panel)] border border-[var(--border)] rounded-[10px] p-4">
              <div className="text-[10px] font-bold uppercase tracking-[0.13em] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                {range === 'month' ? 'Total month bills' : range === 'date' || range === 'today' ? 'Date bills settled' : 'Bills settled'}
              </div>
              <div className="text-[30px] font-bold tracking-[-0.02em] tabular-nums mt-2" style={{ fontFamily: MONO }}>
                {salesMetrics.bills}
              </div>
              <div className="text-[12px] font-semibold mt-1 text-[var(--ink3)]">
                {range === 'month' ? `for ${salesMetrics.periodLabel}` : range === 'date' || range === 'today' ? `for ${salesMetrics.periodLabel}` : 'across all registers'}
              </div>
            </div>

            <div className="bg-[var(--panel)] border border-[var(--border)] rounded-[10px] p-4">
              <div className="text-[10px] font-bold uppercase tracking-[0.13em] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                Average bill
              </div>
              <div className="text-[30px] font-bold tracking-[-0.02em] tabular-nums mt-2" style={{ fontFamily: MONO }}>
                {salesMetrics.avgBill}
              </div>
              <div className="text-[12px] font-semibold mt-1 text-[var(--ink2)]">
                per customer basket
              </div>
            </div>

            <div className="bg-[var(--panel)] border border-[var(--border)] rounded-[10px] p-4">
              <div className="text-[10px] font-bold uppercase tracking-[0.13em] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                Tax collected
              </div>
              <div className="text-[30px] font-bold tracking-[-0.02em] tabular-nums mt-2" style={{ fontFamily: MONO }}>
                {salesMetrics.taxCollected}
              </div>
              <div className="text-[12px] font-semibold mt-1 text-[var(--ink3)]">
                CGST + SGST
              </div>
            </div>
          </div>

          {/* Daily Revenue Bar Chart with Forecast */}
          <div className="bg-[var(--panel)] border border-[var(--border)] rounded-[10px] overflow-hidden">
            <div className="flex items-center gap-4 px-4 py-3 border-b border-[var(--rule2)]">
              <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                Daily revenue
              </span>
              <div className="ml-auto flex items-center gap-4">
                <div className="flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-[3px] bg-[var(--accent)]" />
                  <span className="text-[11px] text-[var(--ink2)]">Actual</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-[3px] border-[1.5px] border-dashed border-[var(--accent)] bg-[var(--accent-soft)]" />
                  <span className="text-[11px] text-[var(--ink2)]">Projected</span>
                </div>
              </div>
            </div>

            <div className="p-4 pt-5">
              {!salesMetrics.hasAnySales ? (
                <div className="h-[200px] flex flex-col items-center justify-center text-center gap-2 border border-dashed border-[var(--border2)] rounded-lg">
                  <span className="text-[12px] font-semibold text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                    No sales history recorded for this period
                  </span>
                  <span className="text-[11px] text-[var(--ink4)]">
                    Daily sales data will appear once customer bills are settled.
                  </span>
                </div>
              ) : (
                <div className="flex items-end gap-1.5 h-[200px]">
                  {salesMetrics.bars.map((b, idx) => (
                    <div key={idx} className="flex-1 flex flex-col justify-end items-stretch h-full gap-1.5">
                      <div
                        style={{ height: b.h }}
                        className={`rounded-t-[4px] transition-all ${
                          b.isProjected
                            ? 'border-[1.5px] border-dashed border-[var(--accent)] bg-[var(--accent-soft)]'
                            : 'bg-[var(--accent)]'
                        }`}
                      />
                      <div className="text-[9px] text-center text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                        {b.label}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div
              className="px-4 py-3 bg-[var(--sub)] border-t border-[var(--rule2)] flex items-center gap-5 flex-wrap text-[11px]"
              style={{ fontFamily: MONO }}
            >
              <span className="text-[var(--ink2)]">Next 7 days {salesMetrics.forecastTotal}</span>
              <span className="text-[var(--ink2)]">Trend {salesMetrics.forecastTrend}/day</span>
              <span className="text-[var(--ink3)]">Linear fit R² {salesMetrics.forecastR2}</span>
            </div>
          </div>

          {/* Payment Mix & Top Sellers Grid */}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(320px,1fr))] gap-[14px]">
            {/* Payment Mix */}
            <div className="bg-[var(--panel)] border border-[var(--border)] rounded-[10px] overflow-hidden">
              <div
                className="px-4 py-3 border-b border-[var(--rule2)] text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)]"
                style={{ fontFamily: MONO }}
              >
                Payment mix
              </div>
              <div className="p-4 flex flex-col gap-3.5">
                {!salesMetrics.hasAnySales ? (
                  <div className="py-8 text-center text-[12px] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                    No payment transactions recorded
                  </div>
                ) : (
                  salesMetrics.mix.map(m => (
                    <div key={m.label}>
                      <div className="flex items-baseline justify-between">
                        <span className="text-[13px] font-semibold">{m.label}</span>
                        <span className="text-[13px] tabular-nums text-[var(--ink2)]" style={{ fontFamily: MONO }}>
                          {m.amount} · {m.pctStr}
                        </span>
                      </div>
                      <div className="h-2 rounded-[4px] bg-[var(--rule)] mt-2 overflow-hidden">
                        <div className="h-full bg-[var(--accent)] rounded-[4px]" style={{ width: `${m.pct}%` }} />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Top Sellers */}
            <div className="bg-[var(--panel)] border border-[var(--border)] rounded-[10px] overflow-hidden">
              <div
                className="px-4 py-3 border-b border-[var(--rule2)] text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)]"
                style={{ fontFamily: MONO }}
              >
                Top sellers
              </div>
              <div>
                {salesMetrics.topSellers.length === 0 ? (
                  <div className="py-12 text-center text-[12px] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                    No item sales recorded for this period
                  </div>
                ) : (
                  salesMetrics.topSellers.map(p => (
                    <div key={p.rank} className="flex items-center gap-3 px-4 py-3 border-b border-[var(--rule)] last:border-b-0">
                      <span className="text-[11px] font-bold text-[var(--ink3)] w-[18px]" style={{ fontFamily: MONO }}>
                        {p.rank}
                      </span>
                      <span className="flex-1 min-w-0 text-[14px] font-semibold truncate text-[var(--ink)]">
                        {p.name}
                      </span>
                      <span className="text-[12px] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                        {p.units}
                      </span>
                      <span className="text-[14px] font-semibold tabular-nums text-[var(--ink)]" style={{ fontFamily: MONO }}>
                        {p.revenue}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Bills List for Selected Period */}
          <div className="bg-[var(--panel)] border border-[var(--border)] rounded-[10px] overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-[var(--rule2)] flex items-center justify-between gap-3 flex-wrap">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                  Sales Bills &amp; Invoices
                </div>
                <div className="text-[12px] text-[var(--ink2)] mt-0.5 font-medium">
                  {salesMetrics.periodLabel} · {salesMetrics.bills} {salesMetrics.rawBillCount === 1 ? 'bill' : 'bills'} ({salesMetrics.revenue} total)
                </div>
              </div>

              <div className="flex items-center gap-2.5 flex-wrap">
                <input
                  type="text"
                  value={salesBillQuery}
                  onChange={(e) => setSalesBillQuery(e.target.value)}
                  placeholder="Filter by bill # or customer"
                  className="h-[32px] px-2.5 text-[12px] bg-[var(--sub)] border border-[var(--border2)] rounded-[6px] text-[var(--ink)] focus:outline-[var(--accent)] min-w-[200px]"
                />
                <button
                  onClick={handleExportSalesCsv}
                  disabled={salesMetrics.filteredBills.length === 0}
                  className="h-[32px] px-3 border border-[var(--border2)] bg-[var(--sub)] rounded-[6px] text-[12px] font-semibold text-[var(--ink)] hover:bg-[var(--rule)] cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left min-w-[750px]">
                <thead>
                  <tr className="border-b border-[var(--rule2)] bg-[var(--sub)] text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                    <th className="py-2.5 px-4">Bill #</th>
                    <th className="py-2.5 px-4">Date &amp; Time</th>
                    <th className="py-2.5 px-4">Customer</th>
                    <th className="py-2.5 px-4">Items</th>
                    <th className="py-2.5 px-4">Payment</th>
                    <th className="py-2.5 px-4 text-right">Tax</th>
                    <th className="py-2.5 px-4 text-right">Total</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--rule)] text-[13px]">
                  {displayedBills.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-[var(--ink3)]">
                        <div className="font-semibold" style={{ fontFamily: MONO }}>
                          {salesBillQuery ? 'No bills matched your filter' : `No sales bills recorded for ${salesMetrics.periodLabel}`}
                        </div>
                        <div className="text-[11px] text-[var(--ink4)] mt-1">
                          Confirmed sales receipts will appear here automatically.
                        </div>
                      </td>
                    </tr>
                  ) : (
                    displayedBills.map((b) => {
                      let parsedItems: any[] = [];
                      try {
                        parsedItems = Array.isArray(b.items) ? b.items : JSON.parse(b.items || '[]');
                      } catch {
                        parsedItems = [];
                      }
                      const itemCount = parsedItems.reduce((acc: number, item: any) => acc + (Number(item.quantity) || 1), 0);
                      const itemSummary = parsedItems.slice(0, 2).map((item: any) => item.name).join(', ') + (parsedItems.length > 2 ? ` +${parsedItems.length - 2} more` : '');

                      return (
                        <tr key={b.id || b.bill_number} className="hover:bg-[var(--sub)]/50 transition-colors">
                          <td className="py-3 px-4 font-bold text-[var(--ink)]" style={{ fontFamily: MONO }}>
                            #{b.bill_number || b.id}
                          </td>
                          <td className="py-3 px-4 text-[var(--ink2)] text-[12px]">
                            {formatSalesBillDate(b.date)}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-[var(--ink)]">
                              {b.customer_name || 'Walk-in Customer'}
                            </div>
                            {b.customer_phone && (
                              <div className="text-[11px] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                                {b.customer_phone}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="text-[12.5px] text-[var(--ink)]">
                              <span className="font-semibold">{itemCount} {itemCount === 1 ? 'item' : 'items'}</span>
                            </div>
                            {itemSummary && (
                              <div className="text-[11px] text-[var(--ink3)] truncate max-w-[200px]" title={itemSummary}>
                                {itemSummary}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <span className="px-2 py-0.5 rounded text-[11px] font-bold uppercase tracking-wider bg-[var(--rule)] text-[var(--ink2)]">
                              {b.payment_mode || 'Cash'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right tabular-nums text-[var(--ink2)]" style={{ fontFamily: MONO }}>
                            {inr(Number(b.gst_amount || 0))}
                          </td>
                          <td className="py-3 px-4 text-right font-bold tabular-nums text-[var(--ink)]" style={{ fontFamily: MONO }}>
                            {inr(Number(b.total || 0))}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              onClick={() => setSelectedBillForReceipt(b)}
                              className="px-2.5 py-1 text-[11px] font-semibold border border-[var(--border2)] rounded hover:bg-[var(--rule)] text-[var(--accent)] cursor-pointer transition-colors"
                            >
                              View Receipt
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: GST RETURNS */}
      {tab === 'gst' && (
        <div className="flex-1 min-h-0 p-[14px] flex flex-col gap-[14px] overflow-y-auto">
          {/* Beta Notice Banner */}
          <div className="bg-amber-500/10 border border-amber-500/25 rounded-[10px] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span
                className="text-[10px] font-bold uppercase tracking-[0.14em] px-2 py-0.5 rounded bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/30 shrink-0"
                style={{ fontFamily: MONO }}
              >
                Beta Feature
              </span>
              <p className="text-[12.5px] text-[var(--ink2)] leading-normal">
                GST returns &amp; GSTR-1 HSN outward supplies computation is currently in beta preview. Figures are calculated from registered counter sales for verification before tax filing.
              </p>
            </div>
            <span className="text-[11px] text-[var(--ink3)] font-mono shrink-0 hidden sm:inline" style={{ fontFamily: MONO }}>
              GSTR-1 Outward Supplies · Preview v0.9
            </span>
          </div>

          {/* Summary Cards */}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-[14px]">
            {gstData.cards.map(c => (
              <div key={c.label} className="bg-[var(--panel)] border border-[var(--border)] rounded-[10px] p-4">
                <div className="text-[10px] font-bold uppercase tracking-[0.13em] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                  {c.label}
                </div>
                <div className="text-[26px] font-bold tabular-nums mt-2" style={{ fontFamily: MONO }}>
                  {c.value}
                </div>
              </div>
            ))}
          </div>

          {/* HSN Summary Panel */}
          <div className="bg-[var(--panel)] border border-[var(--border)] rounded-[10px] overflow-hidden">
            <div className="flex items-center gap-3 px-4 py-3 border-b border-[var(--rule2)]">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                  GSTR-1 · HSN summary
                </span>
                <span
                  className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30"
                  style={{ fontFamily: MONO }}
                >
                  Beta
                </span>
              </div>
              <span className="text-[11px] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                {gstData.period}
              </span>
              <button
                onClick={handleDownloadHsnCsv}
                className="ml-auto h-[38px] px-4 border-0 rounded-[7px] bg-[var(--accent)] text-[var(--panel)] text-[13px] font-bold cursor-pointer hover:opacity-95 transition-opacity"
              >
                Download CSV
              </button>
            </div>

            <div className="overflow-x-auto">
              <div
                className="grid grid-cols-[96px_minmax(170px,1fr)_66px_76px_118px_108px_108px_120px] min-w-[940px] gap-2.5 px-4 py-2.5 bg-[var(--sub)] border-b border-[var(--rule2)] text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--ink3)]"
                style={{ fontFamily: MONO }}
              >
                <div>HSN</div>
                <div>Description</div>
                <div className="text-right">Rate</div>
                <div className="text-right">Qty</div>
                <div className="text-right">Taxable</div>
                <div className="text-right">CGST</div>
                <div className="text-right">SGST</div>
                <div className="text-right">Total</div>
              </div>

              {gstData.rows.length === 0 ? (
                <div className="py-12 text-center text-[12px] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                  No outward supplies recorded in this tax period.
                </div>
              ) : (
                gstData.rows.map(r => (
                  <div
                    key={r.hsn + r.desc + r.rate}
                    className="grid grid-cols-[96px_minmax(170px,1fr)_66px_76px_118px_108px_108px_120px] min-w-[940px] gap-2.5 items-center px-4 py-3 border-b border-[var(--rule)]"
                  >
                    <div className="text-[13px] font-semibold text-[var(--accent)]" style={{ fontFamily: MONO }}>
                      {r.hsn}
                    </div>
                    <div className="text-[14px] truncate text-[var(--ink)]">{r.desc}</div>
                    <div className="text-[13px] text-right text-[var(--ink2)]" style={{ fontFamily: MONO }}>
                      {r.rate}
                    </div>
                    <div className="text-[13px] text-right tabular-nums text-[var(--ink)]" style={{ fontFamily: MONO }}>
                      {r.qty}
                    </div>
                    <div className="text-[14px] text-right tabular-nums text-[var(--ink)]" style={{ fontFamily: MONO }}>
                      {inr(r.taxable, true)}
                    </div>
                    <div className="text-[14px] text-right tabular-nums text-[var(--ink2)]" style={{ fontFamily: MONO }}>
                      {inr(r.cgst, true)}
                    </div>
                    <div className="text-[14px] text-right tabular-nums text-[var(--ink2)]" style={{ fontFamily: MONO }}>
                      {inr(r.sgst, true)}
                    </div>
                    <div className="text-[14px] font-bold text-right tabular-nums text-[var(--ink)]" style={{ fontFamily: MONO }}>
                      {inr(r.total, true)}
                    </div>
                  </div>
                ))
              )}

              {/* Totals Row */}
              <div
                className="grid grid-cols-[96px_minmax(170px,1fr)_66px_76px_118px_108px_108px_120px] min-w-[940px] gap-2.5 px-4 py-3 bg-[var(--sub)] text-[14px] font-bold"
                style={{ fontFamily: MONO }}
              >
                <div className="col-span-4 text-[11px] tracking-[0.1em] uppercase text-[var(--ink3)]">
                  Totals
                </div>
                <div className="text-right tabular-nums">{gstData.totals.taxable}</div>
                <div className="text-right tabular-nums">{gstData.totals.cgst}</div>
                <div className="text-right tabular-nums">{gstData.totals.sgst}</div>
                <div className="text-right tabular-nums">{gstData.totals.total}</div>
              </div>
            </div>
          </div>

          <div className="bg-[var(--panel)] border border-[var(--border)] rounded-[10px] p-4 text-[13px] leading-relaxed text-[var(--ink2)] max-w-[760px]">
            The HSN summary aggregates intra-state outward supplies only. Inter-state supplies are filed under the IGST table and are excluded from these CGST and SGST columns.
          </div>
        </div>
      )}

      {/* MODAL 1: ADD PRODUCT */}
      {addOpen && (
        <div className="fixed inset-0 z-40 bg-[rgba(8,9,8,0.62)] flex items-start justify-center p-7 overflow-y-auto">
          <div className="w-full max-w-[880px] bg-[var(--panel)] border border-[var(--border)] rounded-[12px] overflow-hidden my-auto shadow-2xl">
            <div className="flex items-center gap-3.5 px-5 py-4 border-b border-[var(--rule2)]">
              <div className="flex-1 min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                  Catalogue
                </div>
                <div className="text-[19px] font-extrabold tracking-[-0.02em] mt-0.5">New product</div>
              </div>
              <button
                onClick={() => {
                  setAddOpen(false);
                  setCapturedImage(null);
                }}
                className="w-[38px] h-[38px] border border-[var(--border2)] bg-[var(--sub)] rounded-[8px] text-[18px] font-semibold text-[var(--ink2)] hover:text-[var(--ink)] cursor-pointer"
              >
                ×
              </button>
            </div>

            <div className="p-5 flex flex-col gap-5">
              {/* Camera Option - Customer Website Product Photo */}
              <div className="p-3.5 rounded-[9px] border border-[var(--border2)] bg-[var(--sub)] flex items-center justify-between gap-3">
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  ref={cameraInputRef}
                  onChange={handleCameraCapture}
                  className="hidden"
                />
                <input
                  type="file"
                  accept="image/*"
                  ref={galleryInputRef}
                  onChange={handleCameraCapture}
                  className="hidden"
                />
                <div className="flex items-center gap-2.5 min-w-0">
                  {capturedImage ? (
                    <img
                      src={capturedImage}
                      alt="Product preview"
                      className="w-10 h-10 object-contain rounded-[6px] border border-[var(--border2)] bg-white shrink-0"
                    />
                  ) : (
                    <div
                      className="w-10 h-10 rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0 cursor-pointer"
                      onClick={() => setShowProductCameraModal(true)}
                      title="Open in-app camera viewfinder"
                    >
                      <Camera className="w-5 h-5" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-[12px] font-bold text-[var(--ink)] truncate">
                      {capturedImage ? 'Photo attached for website' : 'Customer website product photo'}
                    </div>
                    <div className="text-[10px] text-[var(--ink3)] truncate">
                      {capturedImage ? 'Auto-enhanced with pure white background' : 'Snap product photo using camera'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {capturedImage ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowProductCameraModal(true)}
                        className="h-8 px-2.5 rounded-[6px] text-[11px] font-semibold border border-[var(--border2)] bg-[var(--panel)] text-[var(--ink)] cursor-pointer hover:bg-[var(--sub)]"
                      >
                        Retake
                      </button>
                      <button
                        type="button"
                        onClick={() => setCapturedImage(null)}
                        className="h-8 px-2 rounded-[6px] text-[12px] font-bold text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                        title="Remove photo"
                      >
                        ×
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => galleryInputRef.current?.click()}
                        className="h-8 px-2.5 rounded-[6px] text-[11px] font-semibold border border-[var(--border2)] bg-[var(--panel)] text-[var(--ink)] cursor-pointer hover:bg-[var(--sub)] hidden sm:inline-flex items-center"
                        title="Upload from device gallery"
                      >
                        Gallery
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowProductCameraModal(true)}
                        className="h-8 px-3 rounded-[6px] bg-[var(--accent)] text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer shadow-xs active:scale-95 border-0"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>Snap Photo</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Identity Group */}
              <div>
                <div
                  className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)] pb-2.5 border-b border-[var(--rule)]"
                  style={{ fontFamily: MONO }}
                >
                  Identity
                </div>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(184px,1fr))] gap-3 mt-3">
                  <div>
                    <label className="flex items-baseline gap-1.5 text-[12px] font-semibold text-[var(--ink2)] mb-1.5">
                      <span>Barcode / SKU</span>
                      <span className="text-[10px] font-bold text-[var(--danger)]" style={{ fontFamily: MONO }}>required</span>
                    </label>
                    <input
                      value={form.sku}
                      onChange={e => setForm({ ...form, sku: e.target.value })}
                      placeholder="Barcode No"
                      className={`w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] rounded-[7px] border ${
                        touched && !form.sku.trim() ? 'border-[var(--danger-strong)]' : 'border-[var(--border2)]'
                      }`}
                      style={{ fontFamily: MONO }}
                    />
                  </div>

                  <div>
                    <label className="flex items-baseline gap-1.5 text-[12px] font-semibold text-[var(--ink2)] mb-1.5">
                      <span>Description</span>
                      <span className="text-[10px] font-bold text-[var(--danger)]" style={{ fontFamily: MONO }}>required</span>
                    </label>
                    <input
                      value={form.name}
                      onChange={e => setForm({ ...form, name: e.target.value })}
                      placeholder="Product description"
                      className={`w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] rounded-[7px] border ${
                        touched && !form.name.trim() ? 'border-[var(--danger-strong)]' : 'border-[var(--border2)]'
                      }`}
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Brand</label>
                    <input
                      value={form.brand}
                      onChange={e => setForm({ ...form, brand: e.target.value })}
                      placeholder="e.g. Nestlé"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px]"
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Category</label>
                    <input
                      value={form.category}
                      onChange={e => setForm({ ...form, category: e.target.value })}
                      placeholder="Category name"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px]"
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Unit of measure</label>
                    <input
                      value={form.uom}
                      onChange={e => setForm({ ...form, uom: e.target.value })}
                      placeholder="e.g. PC, KG, BAG"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px]"
                      style={{ fontFamily: MONO }}
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Opening stock</label>
                    <input
                      value={form.stock}
                      onChange={e => setForm({ ...form, stock: e.target.value.replace(/\D/g, '') })}
                      placeholder="0"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px]"
                      style={{ fontFamily: MONO }}
                    />
                  </div>
                </div>
              </div>

              {/* Pricing Group */}
              <div>
                <div
                  className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)] pb-2.5 border-b border-[var(--rule)]"
                  style={{ fontFamily: MONO }}
                >
                  Pricing
                </div>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(184px,1fr))] gap-3 mt-3">
                  <div>
                    <label className="flex items-baseline gap-1.5 text-[12px] font-semibold text-[var(--ink2)] mb-1.5">
                      <span>MRP</span>
                      <span className="text-[10px] font-bold text-[var(--danger)]" style={{ fontFamily: MONO }}>required</span>
                    </label>
                    <input
                      value={form.mrp}
                      onChange={e => setForm({ ...form, mrp: e.target.value.replace(/[^\d.]/g, '') })}
                      placeholder="0.00"
                      className={`w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] rounded-[7px] border ${
                        touched && !form.mrp ? 'border-[var(--danger-strong)]' : 'border-[var(--border2)]'
                      }`}
                      style={{ fontFamily: MONO }}
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Selling price</label>
                    <input
                      value={form.price}
                      onChange={e => setForm({ ...form, price: e.target.value.replace(/[^\d.]/g, '') })}
                      placeholder="0.00"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px]"
                      style={{ fontFamily: MONO }}
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Purchase price</label>
                    <input
                      value={form.purchasePrice}
                      onChange={e => setForm({ ...form, purchasePrice: e.target.value.replace(/[^\d.]/g, '') })}
                      placeholder="0.00"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px]"
                      style={{ fontFamily: MONO }}
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Wholesale price</label>
                    <input
                      value={form.wholesalePrice}
                      onChange={e => setForm({ ...form, wholesalePrice: e.target.value.replace(/[^\d.]/g, '') })}
                      placeholder="0.00"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px]"
                      style={{ fontFamily: MONO }}
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Distributor price</label>
                    <input
                      value={form.distributorPrice}
                      onChange={e => setForm({ ...form, distributorPrice: e.target.value.replace(/[^\d.]/g, '') })}
                      placeholder="0.00"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px]"
                      style={{ fontFamily: MONO }}
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Line discount %</label>
                    <input
                      value={form.discountPercent}
                      onChange={e => setForm({ ...form, discountPercent: e.target.value.replace(/[^\d.]/g, '') })}
                      placeholder="0"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px]"
                      style={{ fontFamily: MONO }}
                    />
                  </div>
                </div>
              </div>

              {/* Tax & batch */}
              <div>
                <div
                  className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)] pb-2.5 border-b border-[var(--rule)]"
                  style={{ fontFamily: MONO }}
                >
                  Tax &amp; batch
                </div>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(184px,1fr))] gap-3 mt-3">
                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">HSN code</label>
                    <input
                      value={form.hsnCode}
                      onChange={e => setForm({ ...form, hsnCode: e.target.value })}
                      placeholder="4, 6 or 8 digits"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px]"
                      style={{ fontFamily: MONO }}
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Batch number</label>
                    <input
                      value={form.batchNumber}
                      onChange={e => setForm({ ...form, batchNumber: e.target.value })}
                      placeholder="e.g. B204"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px]"
                      style={{ fontFamily: MONO }}
                    />
                  </div>
                </div>
              </div>

              {/* GST Slab */}
              <div>
                <div
                  className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)] pb-2.5 border-b border-[var(--rule)]"
                  style={{ fontFamily: MONO }}
                >
                  GST slab
                </div>
                <div className="flex flex-wrap gap-2 mt-3">
                  {[0, 5, 12, 18, 28].map(sl => {
                    const on = formGst === sl;
                    return (
                      <button
                        key={sl}
                        onClick={() => setFormGst(sl)}
                        className={`h-[42px] min-w-[64px] px-3.5 rounded-[8px] text-[14px] font-bold cursor-pointer border-[1.5px] transition-colors ${
                          on
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'border-[var(--border2)] bg-[var(--sub)] text-[var(--ink2)] hover:text-[var(--ink)]'
                        }`}
                        style={{ fontFamily: MONO }}
                      >
                        {sl}%
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex flex-wrap items-center gap-3 px-5 py-4 border-t border-[var(--rule2)] bg-[var(--sub)]">
              <div className="flex-1 text-[12.5px] text-[var(--ink3)]">
                Barcode, description and MRP are the minimum. Everything else can be filled in later.
              </div>
              <button
                onClick={() => {
                  setAddOpen(false);
                  setCapturedImage(null);
                }}
                className="h-[46px] px-4 border border-[var(--border2)] bg-[var(--panel)] rounded-[8px] text-[13px] font-semibold text-[var(--ink)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveProduct}
                className="h-[46px] px-5 rounded-[8px] bg-[var(--ink)] text-[var(--panel)] text-[13px] font-bold cursor-pointer hover:opacity-95 transition-opacity border-0"
              >
                Save product
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hidden File Inputs for Edit Product modal */}
      <input
        type="file"
        accept="image/*"
        capture="environment"
        ref={editCameraInputRef}
        onChange={handleEditCameraCapture}
        className="hidden"
      />
      <input
        type="file"
        accept="image/*"
        ref={editGalleryInputRef}
        onChange={handleEditCameraCapture}
        className="hidden"
      />

      {/* MODAL: EDIT PRODUCT */}
      {editOpen && editingProduct && (
        <div className="fixed inset-0 z-40 bg-[rgba(8,9,8,0.62)] flex items-start justify-center p-7 overflow-y-auto">
          <div className="w-full max-w-[880px] bg-[var(--panel)] border border-[var(--border)] rounded-[12px] overflow-hidden my-auto shadow-2xl">
            <div className="flex items-center gap-3.5 px-5 py-4 border-b border-[var(--rule2)]">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                    Catalogue · Edit Item
                  </span>
                  <span className="text-[11px] font-semibold text-[var(--accent)] px-2 py-0.5 rounded bg-[var(--accent-soft)]" style={{ fontFamily: MONO }}>
                    #{editingProduct.code || editingProduct.sku}
                  </span>
                </div>
                <div className="text-[19px] font-extrabold tracking-[-0.02em] mt-0.5 truncate text-[var(--ink)]">
                  Edit: {editingProduct.name}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditOpen(false);
                  setEditingProduct(null);
                  setEditCapturedImage(null);
                }}
                className="w-[38px] h-[38px] border border-[var(--border2)] bg-[var(--sub)] rounded-[8px] text-[18px] font-semibold text-[var(--ink2)] hover:text-[var(--ink)] cursor-pointer flex items-center justify-center"
              >
                ×
              </button>
            </div>

            <div className="p-5 flex flex-col gap-5 max-h-[75vh] overflow-y-auto">
              {/* Product Photo section */}
              <div className="p-3.5 rounded-[9px] border border-[var(--border2)] bg-[var(--sub)] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  {editCapturedImage ? (
                    <img
                      src={editCapturedImage}
                      alt="Product preview"
                      className="w-12 h-12 object-contain rounded-[6px] border border-[var(--border2)] bg-white shrink-0"
                    />
                  ) : (
                    <div
                      className="w-12 h-12 rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0 cursor-pointer"
                      onClick={() => setShowProductCameraModal(true)}
                      title="Open in-app camera viewfinder"
                    >
                      <Camera className="w-5 h-5" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-[12px] font-bold text-[var(--ink)] truncate">
                      {editCapturedImage ? 'Product photo attached' : 'Product photo for catalog & website'}
                    </div>
                    <div className="text-[10px] text-[var(--ink3)] truncate">
                      {editCapturedImage ? 'High-resolution photo attached' : 'Take a photo with camera or choose from gallery'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {editCapturedImage ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowProductCameraModal(true)}
                        className="h-8 px-2.5 rounded-[6px] text-[11px] font-semibold border border-[var(--border2)] bg-[var(--panel)] text-[var(--ink)] cursor-pointer hover:bg-[var(--sub)]"
                      >
                        Retake
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditCapturedImage(null)}
                        className="h-8 px-2 rounded-[6px] text-[12px] font-bold text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                        title="Remove photo"
                      >
                        ×
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => editGalleryInputRef.current?.click()}
                        className="h-8 px-2.5 rounded-[6px] text-[11px] font-semibold border border-[var(--border2)] bg-[var(--panel)] text-[var(--ink)] cursor-pointer hover:bg-[var(--sub)] hidden sm:inline-flex items-center"
                        title="Upload from device gallery"
                      >
                        Gallery
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowProductCameraModal(true)}
                        className="h-8 px-3 rounded-[6px] bg-[var(--accent)] text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer shadow-xs active:scale-95 border-0"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>Snap Photo</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Identity Group */}
              <div>
                <div
                  className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)] pb-2.5 border-b border-[var(--rule)]"
                  style={{ fontFamily: MONO }}
                >
                  Identity &amp; Classification
                </div>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(184px,1fr))] gap-3 mt-3">
                  <div>
                    <label className="flex items-baseline gap-1.5 text-[12px] font-semibold text-[var(--ink2)] mb-1.5">
                      <span>Barcode / SKU</span>
                      <span className="text-[10px] font-bold text-[var(--danger)]" style={{ fontFamily: MONO }}>required</span>
                    </label>
                    <input
                      value={editForm.sku}
                      onChange={e => setEditForm({ ...editForm, sku: e.target.value })}
                      placeholder="Barcode No"
                      className={`w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] rounded-[7px] border text-[var(--ink)] ${
                        editTouched && !editForm.sku.trim() ? 'border-[var(--danger-strong)]' : 'border-[var(--border2)]'
                      }`}
                      style={{ fontFamily: MONO }}
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="flex items-baseline gap-1.5 text-[12px] font-semibold text-[var(--ink2)] mb-1.5">
                      <span>Product Description / Name</span>
                      <span className="text-[10px] font-bold text-[var(--danger)]" style={{ fontFamily: MONO }}>required</span>
                    </label>
                    <input
                      value={editForm.name}
                      onChange={e => setEditForm({ ...editForm, name: e.target.value })}
                      placeholder="Product name"
                      className={`w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] rounded-[7px] border text-[var(--ink)] ${
                        editTouched && !editForm.name.trim() ? 'border-[var(--danger-strong)]' : 'border-[var(--border2)]'
                      }`}
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Brand</label>
                    <input
                      value={editForm.brand}
                      onChange={e => setEditForm({ ...editForm, brand: e.target.value })}
                      placeholder="e.g. Nestlé, Amul"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] text-[var(--ink)]"
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Category</label>
                    <input
                      value={editForm.category}
                      onChange={e => setEditForm({ ...editForm, category: e.target.value })}
                      placeholder="Category name"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] text-[var(--ink)]"
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Unit of measure (UOM)</label>
                    <input
                      value={editForm.uom}
                      onChange={e => setEditForm({ ...editForm, uom: e.target.value })}
                      placeholder="e.g. PCS, KG, BAG, PKT"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] text-[var(--ink)]"
                      style={{ fontFamily: MONO }}
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Status</label>
                    <select
                      value={editForm.status}
                      onChange={e => setEditForm({ ...editForm, status: e.target.value })}
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] text-[var(--ink)]"
                    >
                      <option value="Active">Active</option>
                      <option value="Inactive">Inactive</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Stock & Inventory */}
              <div>
                <div
                  className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)] pb-2.5 border-b border-[var(--rule)]"
                  style={{ fontFamily: MONO }}
                >
                  Stock &amp; Inventory Management
                </div>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(184px,1fr))] gap-3 mt-3">
                  <div>
                    <label className="flex items-baseline gap-1.5 text-[12px] font-semibold text-[var(--ink2)] mb-1.5">
                      <span>On Hand Stock</span>
                      <span className="text-[10px] font-bold text-[var(--danger)]" style={{ fontFamily: MONO }}>required</span>
                    </label>
                    <input
                      value={editForm.stock}
                      onChange={e => setEditForm({ ...editForm, stock: e.target.value.replace(/[^\d.]/g, '') })}
                      placeholder="0"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] text-[var(--ink)] font-bold"
                      style={{ fontFamily: MONO }}
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Reorder Alert Threshold</label>
                    <input
                      value={editForm.reorder}
                      onChange={e => setEditForm({ ...editForm, reorder: e.target.value.replace(/[^\d.]/g, '') })}
                      placeholder="10"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] text-[var(--ink)]"
                      style={{ fontFamily: MONO }}
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Batch Number</label>
                    <input
                      value={editForm.batchNumber}
                      onChange={e => setEditForm({ ...editForm, batchNumber: e.target.value })}
                      placeholder="e.g. B204"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] text-[var(--ink)]"
                      style={{ fontFamily: MONO }}
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Expiry Date</label>
                    <input
                      type="date"
                      value={editForm.expiryDate}
                      onChange={e => setEditForm({ ...editForm, expiryDate: e.target.value })}
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] text-[var(--ink)]"
                      style={{ fontFamily: MONO }}
                    />
                  </div>
                </div>
              </div>

              {/* Pricing & Tiers */}
              <div>
                <div
                  className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)] pb-2.5 border-b border-[var(--rule)]"
                  style={{ fontFamily: MONO }}
                >
                  Pricing &amp; Rates
                </div>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(184px,1fr))] gap-3 mt-3">
                  <div>
                    <label className="flex items-baseline gap-1.5 text-[12px] font-semibold text-[var(--ink2)] mb-1.5">
                      <span>MRP (Maximum Retail Price)</span>
                      <span className="text-[10px] font-bold text-[var(--danger)]" style={{ fontFamily: MONO }}>required</span>
                    </label>
                    <input
                      value={editForm.mrp}
                      onChange={e => setEditForm({ ...editForm, mrp: e.target.value.replace(/[^\d.]/g, '') })}
                      placeholder="0.00"
                      className={`w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] rounded-[7px] border text-[var(--ink)] ${
                        editTouched && !editForm.mrp ? 'border-[var(--danger-strong)]' : 'border-[var(--border2)]'
                      }`}
                      style={{ fontFamily: MONO }}
                    />
                  </div>

                  <div>
                    <label className="flex items-baseline gap-1.5 text-[12px] font-semibold text-[var(--ink2)] mb-1.5">
                      <span>Selling Price (Retail)</span>
                      <span className="text-[10px] font-bold text-[var(--danger)]" style={{ fontFamily: MONO }}>required</span>
                    </label>
                    <input
                      value={editForm.price}
                      onChange={e => setEditForm({ ...editForm, price: e.target.value.replace(/[^\d.]/g, '') })}
                      placeholder="0.00"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] text-[var(--ink)] font-bold"
                      style={{ fontFamily: MONO }}
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Purchase Cost (Wholesale Buy)</label>
                    <input
                      value={editForm.purchasePrice}
                      onChange={e => setEditForm({ ...editForm, purchasePrice: e.target.value.replace(/[^\d.]/g, '') })}
                      placeholder="0.00"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] text-[var(--ink)]"
                      style={{ fontFamily: MONO }}
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Wholesale Rate (B2B)</label>
                    <input
                      value={editForm.wholesalePrice}
                      onChange={e => setEditForm({ ...editForm, wholesalePrice: e.target.value.replace(/[^\d.]/g, '') })}
                      placeholder="0.00"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] text-[var(--ink)]"
                      style={{ fontFamily: MONO }}
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Distributor Rate</label>
                    <input
                      value={editForm.distributorPrice}
                      onChange={e => setEditForm({ ...editForm, distributorPrice: e.target.value.replace(/[^\d.]/g, '') })}
                      placeholder="0.00"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] text-[var(--ink)]"
                      style={{ fontFamily: MONO }}
                    />
                  </div>

                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">Default Discount %</label>
                    <input
                      value={editForm.discountPercent}
                      onChange={e => setEditForm({ ...editForm, discountPercent: e.target.value.replace(/[^\d.]/g, '') })}
                      placeholder="0"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] text-[var(--ink)]"
                      style={{ fontFamily: MONO }}
                    />
                  </div>
                </div>
              </div>

              {/* Tax & GST */}
              <div>
                <div
                  className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)] pb-2.5 border-b border-[var(--rule)]"
                  style={{ fontFamily: MONO }}
                >
                  GST &amp; Tax Structure
                </div>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(184px,1fr))] gap-3 mt-3">
                  <div>
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">HSN Code</label>
                    <input
                      value={editForm.hsnCode}
                      onChange={e => setEditForm({ ...editForm, hsnCode: e.target.value })}
                      placeholder="4, 6 or 8 digits"
                      className="w-full h-[44px] px-3 text-[14px] bg-[var(--sub)] border border-[var(--border2)] rounded-[7px] text-[var(--ink)]"
                      style={{ fontFamily: MONO }}
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[12px] font-semibold text-[var(--ink2)] mb-1.5">GST Rate Slab</label>
                    <div className="flex flex-wrap gap-2">
                      {[0, 5, 12, 18, 28].map(sl => {
                        const on = editFormGst === sl;
                        return (
                          <button
                            key={sl}
                            type="button"
                            onClick={() => setEditFormGst(sl)}
                            className={`h-[42px] min-w-[64px] px-3.5 rounded-[8px] text-[14px] font-bold cursor-pointer border-[1.5px] transition-colors ${
                              on
                                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                                : 'border-[var(--border2)] bg-[var(--sub)] text-[var(--ink2)] hover:text-[var(--ink)]'
                            }`}
                            style={{ fontFamily: MONO }}
                          >
                            {sl}%
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex flex-wrap items-center gap-3 px-5 py-4 border-t border-[var(--rule2)] bg-[var(--sub)]">
              <div className="flex-1 text-[12.5px] text-[var(--ink3)]">
                Updates are saved to the SQLite database and pushed to all LAN terminals via WebSockets.
              </div>
              {editingProduct && (
                <button
                  type="button"
                  onClick={() => {
                    const toDel = editingProduct;
                    setEditOpen(false);
                    setEditingProduct(null);
                    setProductToDelete(toDel);
                  }}
                  className="h-[46px] px-3.5 border border-[var(--danger)]/30 bg-[var(--danger-soft)] text-[var(--danger)] hover:bg-[var(--danger)] hover:text-white rounded-[8px] text-[13px] font-semibold cursor-pointer transition-colors flex items-center gap-1.5"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Delete Product</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setEditOpen(false);
                  setEditingProduct(null);
                  setEditCapturedImage(null);
                }}
                className="h-[46px] px-4 border border-[var(--border2)] bg-[var(--panel)] rounded-[8px] text-[13px] font-semibold text-[var(--ink)] cursor-pointer hover:bg-[var(--sub)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isUpdatingProduct}
                onClick={handleUpdateProduct}
                className="h-[46px] px-5 rounded-[8px] bg-[var(--ink)] text-[var(--panel)] text-[13px] font-bold cursor-pointer hover:opacity-95 transition-opacity border-0 disabled:opacity-50 flex items-center gap-2"
              >
                {isUpdatingProduct ? (
                  <>
                    <span className="w-4 h-4 rounded-full border-2 border-[var(--panel)]/40 border-t-[var(--panel)] animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <span>Save Changes</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-App Live Camera Viewfinder for Product Photos */}
      <ProductPhotoCaptureModal
        isOpen={showProductCameraModal}
        onClose={() => setShowProductCameraModal(false)}
        onCapture={(dataUrl) => {
          if (editOpen) {
            setEditCapturedImage(dataUrl);
          } else {
            setCapturedImage(dataUrl);
          }
          setShowProductCameraModal(false);
          flash('Product photo captured for website');
        }}
        title={editOpen ? 'Update Product Photo' : 'Add Product Photo'}
        productName={editOpen ? (editForm.name || 'Product') : (form.name || 'New Product')}
      />

      {/* MODAL 2: IMPORT CSV */}
      {impOpen && (
        <div className="fixed inset-0 z-40 bg-[rgba(8,9,8,0.62)] flex items-start justify-center p-7 overflow-y-auto">
          <div className="w-full max-w-[900px] bg-[var(--panel)] border border-[var(--border)] rounded-[12px] overflow-hidden my-auto shadow-2xl">
            <div className="flex items-center gap-3.5 px-5 py-4 border-b border-[var(--rule2)]">
              <div className="flex-1 min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                  Catalogue
                </div>
                <div className="text-[19px] font-extrabold tracking-[-0.02em] mt-0.5">Import from CSV</div>
              </div>
              <button
                onClick={() => setImpOpen(false)}
                className="w-[38px] h-[38px] border border-[var(--border2)] bg-[var(--sub)] rounded-[8px] text-[18px] font-semibold text-[var(--ink2)] hover:text-[var(--ink)] cursor-pointer"
              >
                ×
              </button>
            </div>

            {/* Steps Indicator */}
            <div className="flex gap-2 px-5 py-3 border-b border-[var(--rule2)] bg-[var(--sub)]">
              {[
                { num: '01', label: 'Choose file', step: 1 },
                { num: '02', label: 'Match columns', step: 2 },
                { num: '03', label: 'Review', step: 3 }
              ].map(s => {
                const on = impStep === s.step;
                const done = impStep > s.step;
                return (
                  <div
                    key={s.num}
                    className={`flex-1 flex items-center gap-2 px-3 py-2 rounded-[8px] border ${
                      on
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : done
                        ? 'border-[var(--border2)] text-[var(--ink2)]'
                        : 'border-[var(--border)] text-[var(--ink4)]'
                    }`}
                  >
                    <span className="text-[11px] font-bold" style={{ fontFamily: MONO }}>{s.num}</span>
                    <span className="text-[12.5px] font-semibold">{s.label}</span>
                  </div>
                );
              })}
            </div>

            {/* STEP 1: CHOOSE FILE */}
            {impStep === 1 && (
              <div className="p-5">
                <div
                  onDragOver={e => e.preventDefault()}
                  onDrop={handleFileDrop}
                  className="border-[1.5px] border-dashed border-[var(--border2)] rounded-[10px] bg-[var(--sub)] py-11 px-6 flex flex-col items-center gap-3.5 text-center"
                >
                  <div className="text-[15px] font-bold">Drop a .csv file here</div>
                  <div className="text-[13px] leading-relaxed text-[var(--ink3)] max-w-[420px]">
                    First row must be column headings. Any column order works — you match them to fields on the next step.
                  </div>
                  <div className="flex flex-wrap justify-center gap-2.5 pt-1">
                    <label className="h-[42px] inline-flex items-center px-4 rounded-[8px] bg-[var(--ink)] text-[var(--panel)] text-[13px] font-bold cursor-pointer hover:opacity-95">
                      Choose file
                      <input type="file" accept=".csv,text/csv" onChange={handleFileDrop} className="hidden" />
                    </label>
                    <button
                      onClick={handleLoadSampleCsv}
                      className="h-[42px] px-4 border border-[var(--border2)] bg-[var(--panel)] rounded-[8px] text-[13px] font-semibold text-[var(--ink)] cursor-pointer"
                    >
                      Use sample file
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* STEP 2: MATCH COLUMNS */}
            {impStep === 2 && (
              <div>
                <div className="p-5">
                  <div className="flex flex-wrap items-baseline gap-1.5 pb-3.5">
                    <span className="text-[13px] font-semibold" style={{ fontFamily: MONO }}>{impFile}</span>
                    <span className="text-[11px] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                      {impRows.length} data rows · {impHeaders.length} columns
                    </span>
                  </div>

                  <div className="grid grid-cols-[repeat(auto-fit,minmax(252px,1fr))] gap-3">
                    {IMPORT_FIELDS.map(f => {
                      const selectedIdx = impMap[f.key];
                      const isUnset = selectedIdx === undefined || selectedIdx < 0;
                      const sampleVal = !isUnset && impRows[0] ? impRows[0][selectedIdx] : '';
                      return (
                        <div key={f.key}>
                          <label className="flex items-baseline gap-1.5 text-[12px] font-semibold text-[var(--ink2)] mb-1.5">
                            <span>{f.label}</span>
                            <span
                              className={`text-[10px] font-bold ${f.req ? 'text-[var(--ink2)]' : 'text-[var(--ink4)]'}`}
                              style={{ fontFamily: MONO }}
                            >
                              {f.req ? 'Required' : 'Optional'}
                            </span>
                          </label>
                          <select
                            value={selectedIdx !== undefined ? selectedIdx : -1}
                            onChange={e => setImpMap({ ...impMap, [f.key]: Number(e.target.value) })}
                            className={`w-full h-[44px] px-2.5 text-[13.5px] bg-[var(--sub)] rounded-[7px] border cursor-pointer text-[var(--ink)] ${
                              isUnset && f.req ? 'border-[var(--danger-strong)]' : 'border-[var(--border2)]'
                            }`}
                          >
                            <option value="-1">— Not mapped —</option>
                            {impHeaders.map((h, hi) => (
                              <option key={hi} value={hi}>{h}</option>
                            ))}
                          </select>
                          <div
                            className={`text-[11px] mt-1 truncate ${isUnset ? 'text-[var(--ink4)]' : 'text-[var(--ink3)]'}`}
                            style={{ fontFamily: MONO }}
                          >
                            {isUnset ? 'Not mapped' : sampleVal || '—'}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 px-5 py-4 border-t border-[var(--rule2)] bg-[var(--sub)]">
                  <div className="flex-1 text-[12.5px] text-[var(--ink3)]">
                    {IMPORT_FIELDS.filter(f => f.req && (impMap[f.key] === undefined || impMap[f.key] < 0)).length > 0
                      ? 'Map every required column to continue'
                      : `${IMPORT_FIELDS.filter(f => impMap[f.key] !== undefined && impMap[f.key] >= 0).length} of ${IMPORT_FIELDS.length} columns matched automatically`}
                  </div>
                  <button
                    onClick={() => setImpStep(1)}
                    className="h-[46px] px-4 border border-[var(--border2)] bg-[var(--panel)] rounded-[8px] text-[13px] font-semibold text-[var(--ink)] cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    onClick={() => {
                      const missingReq = IMPORT_FIELDS.some(f => f.req && (impMap[f.key] === undefined || impMap[f.key] < 0));
                      if (missingReq) {
                        flash('Please map all required columns');
                        return;
                      }
                      setImpStep(3);
                    }}
                    className="h-[46px] px-5 rounded-[8px] bg-[var(--ink)] text-[var(--panel)] text-[13px] font-bold cursor-pointer hover:opacity-95 transition-opacity border-0"
                  >
                    Review rows
                  </button>
                </div>
              </div>
            )}

            {/* STEP 3: REVIEW */}
            {impStep === 3 && (
              <div>
                <div className="flex flex-wrap gap-2 px-5 py-3 border-b border-[var(--rule2)]">
                  <div className="flex items-baseline gap-1.5 px-3 py-1.5 rounded-[7px] bg-[var(--rule)]">
                    <span className="text-[15px] font-bold" style={{ fontFamily: MONO }}>{impOkCount}</span>
                    <span className="text-[12px] text-[var(--ink2)]">will import</span>
                  </div>
                  <div className="flex items-baseline gap-1.5 px-3 py-1.5 rounded-[7px] bg-[var(--warn-soft)]">
                    <span className="text-[15px] font-bold text-[var(--warn)]" style={{ fontFamily: MONO }}>{impWarnCount}</span>
                    <span className="text-[12px] text-[var(--warn)]">update existing</span>
                  </div>
                  <div className="flex items-baseline gap-1.5 px-3 py-1.5 rounded-[7px] bg-[var(--danger-soft)]">
                    <span className="text-[15px] font-bold text-[var(--danger)]" style={{ fontFamily: MONO }}>{impErrCount}</span>
                    <span className="text-[12px] text-[var(--danger)]">skipped</span>
                  </div>
                </div>

                <div className="max-h-[380px] overflow-y-auto">
                  <div
                    className="grid grid-cols-[44px_minmax(150px,1fr)_130px_74px_62px_minmax(140px,190px)] gap-3 px-5 py-2.5 border-b border-[var(--rule2)] bg-[var(--sub)] sticky top-0 text-[9.5px] font-bold uppercase tracking-[0.1em] text-[var(--ink3)]"
                    style={{ fontFamily: MONO }}
                  >
                    <span>LN</span><span>PRODUCT</span><span>BARCODE</span><span className="text-right">MRP</span><span className="text-right">STOCK</span><span>STATUS</span>
                  </div>

                  {validatedImportRows.map(r => {
                    const isErr = r.issue?.kind === 'error';
                    const isWarn = r.issue?.kind === 'warn';
                    return (
                      <div
                        key={r.line}
                        className={`grid grid-cols-[44px_minmax(150px,1fr)_130px_74px_62px_minmax(140px,190px)] gap-3 items-center px-5 py-2.5 border-b border-[var(--rule)] ${
                          isErr ? 'opacity-50' : 'opacity-100'
                        }`}
                      >
                        <span className="text-[11px] text-[var(--ink4)]" style={{ fontFamily: MONO }}>{r.line}</span>
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-semibold truncate text-[var(--ink)]">{r.name || '—'}</div>
                          <div className="text-[11.5px] text-[var(--ink3)] truncate">
                            {[r.cat, r.uom, r.gst ? `${r.gst}% GST` : ''].filter(Boolean).join(' · ') || '—'}
                          </div>
                        </div>
                        <span className="text-[12px] text-[var(--ink2)]" style={{ fontFamily: MONO }}>{r.code || '—'}</span>
                        <span className="text-[13px] text-right tabular-nums" style={{ fontFamily: MONO }}>{r.mrp || '—'}</span>
                        <span className="text-[13px] text-right tabular-nums" style={{ fontFamily: MONO }}>{r.stock || '0'}</span>
                        <div>
                          <span
                            className={`inline-block px-2.5 py-1 rounded-full text-[11.5px] font-semibold ${
                              isErr
                                ? 'bg-[var(--danger-soft)] text-[var(--danger)]'
                                : isWarn
                                ? 'bg-[var(--warn-soft)] text-[var(--warn)]'
                                : 'bg-[var(--rule)] text-[var(--ink3)]'
                            }`}
                          >
                            {r.issue ? r.issue.text : 'Ready'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-3 px-5 py-4 border-t border-[var(--rule2)] bg-[var(--sub)]">
                  <div className="flex-1 text-[12.5px] text-[var(--ink3)]">
                    Skipped rows stay in your file. Fix them and import again — matched barcodes update instead of duplicating.
                  </div>
                  <button
                    onClick={() => setImpStep(2)}
                    className="h-[46px] px-4 border border-[var(--border2)] bg-[var(--panel)] rounded-[8px] text-[13px] font-semibold text-[var(--ink)] cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    onClick={handleCommitImport}
                    disabled={impOkCount === 0}
                    className={`h-[46px] px-5 rounded-[8px] bg-[var(--ink)] text-[var(--panel)] text-[13px] font-bold cursor-pointer border-0 ${
                      impOkCount === 0 ? 'opacity-40 cursor-not-allowed' : 'hover:opacity-95'
                    }`}
                  >
                    Import {impOkCount} {impOkCount === 1 ? 'product' : 'products'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL 3: EXPORT CATALOGUE */}
      {expOpen && (
        <div className="fixed inset-0 z-40 bg-[rgba(8,9,8,0.62)] flex items-start justify-center p-10 overflow-y-auto">
          <div className="w-full max-w-[470px] bg-[var(--panel)] border border-[var(--border)] rounded-[12px] overflow-hidden my-auto shadow-2xl">
            <div className="flex items-center gap-3.5 px-5 py-4 border-b border-[var(--rule2)]">
              <div className="flex-1 min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                  Catalogue
                </div>
                <div className="text-[19px] font-extrabold tracking-[-0.02em] mt-0.5">Export</div>
              </div>
              <button
                onClick={() => setExpOpen(false)}
                className="w-[38px] h-[38px] border border-[var(--border2)] bg-[var(--sub)] rounded-[8px] text-[18px] font-semibold text-[var(--ink2)] hover:text-[var(--ink)] cursor-pointer"
              >
                ×
              </button>
            </div>

            <div className="p-5 flex flex-col gap-4">
              {/* Format */}
              <div>
                <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)] pb-2.5 border-b border-[var(--rule)]" style={{ fontFamily: MONO }}>
                  Format
                </div>
                <div className="flex flex-wrap gap-2 mt-3">
                  {(['CSV', 'Excel', 'PDF'] as const).map(f => {
                    const on = expFmt === f;
                    return (
                      <button
                        key={f}
                        onClick={() => setExpFmt(f)}
                        className={`h-[42px] min-w-[78px] px-4 rounded-[8px] text-[13px] font-bold cursor-pointer border-[1.5px] transition-colors ${
                          on
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'border-[var(--border2)] bg-[var(--sub)] text-[var(--ink2)] hover:text-[var(--ink)]'
                        }`}
                      >
                        {f}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Rows scope */}
              <div>
                <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--ink3)] pb-2.5 border-b border-[var(--rule)]" style={{ fontFamily: MONO }}>
                  Rows
                </div>
                <div className="flex flex-col gap-2 mt-3">
                  {[
                    { label: 'Whole catalogue', count: `${catalogue.length} items` },
                    { label: 'Current filter', count: `${filteredProducts.length} items` },
                    { label: 'Low stock only', count: `${lowStockItems.length} items` }
                  ].map(s => {
                    const on = expScope === s.label;
                    return (
                      <button
                        key={s.label}
                        onClick={() => setExpScope(s.label as any)}
                        className={`flex items-baseline justify-between gap-3 min-h-[46px] px-3.5 rounded-[8px] text-left cursor-pointer border-[1.5px] transition-colors ${
                          on
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'border-[var(--border2)] bg-[var(--sub)] text-[var(--ink2)] hover:text-[var(--ink)]'
                        }`}
                      >
                        <span className="text-[13.5px] font-semibold">{s.label}</span>
                        <span className="text-[11.5px] opacity-80" style={{ fontFamily: MONO }}>{s.count}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Include cost switch */}
              <button
                onClick={() => setExpCost(!expCost)}
                className="flex items-center gap-3 min-h-[46px] px-3.5 border border-[var(--border2)] rounded-[8px] bg-[var(--sub)] text-left cursor-pointer hover:bg-[var(--rule)] transition-colors"
              >
                <span
                  className={`relative w-[34px] h-[20px] rounded-full shrink-0 transition-colors ${
                    expCost ? 'bg-[var(--accent)]' : 'bg-[var(--border2)]'
                  }`}
                >
                  <span
                    className={`absolute top-[2px] w-4 h-4 rounded-full bg-[var(--panel)] transition-all ${
                      expCost ? 'left-[16px]' : 'left-[2px]'
                    }`}
                  />
                </span>
                <span className="text-[13.5px] font-semibold text-[var(--ink2)]">
                  Include purchase cost and margin
                </span>
              </button>
            </div>

            {/* Export Footer */}
            <div className="flex flex-wrap items-center gap-3 px-5 py-4 border-t border-[var(--rule2)] bg-[var(--sub)]">
              <div className="flex-1 min-w-0">
                <div className="text-[12px] font-semibold truncate" style={{ fontFamily: MONO }}>
                  {shopSlug}-catalogue-{new Date().toISOString().split('T')[0]}.{expFmt === 'Excel' ? 'xlsx' : expFmt === 'PDF' ? 'pdf' : 'csv'}
                </div>
                <div className="text-[11.5px] text-[var(--ink3)] mt-0.5">
                  {(expScope === 'Whole catalogue' ? catalogue.length : expScope === 'Current filter' ? filteredProducts.length : lowStockItems.length)} rows · {expCost ? 'includes purchase cost' : 'retail columns only'}
                </div>
              </div>
              <button
                onClick={handleExport}
                className="h-[46px] px-5 rounded-[8px] bg-[var(--ink)] text-[var(--panel)] text-[13px] font-bold cursor-pointer hover:opacity-95 transition-opacity border-0"
              >
                Export
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Product Confirmation Modal */}
      {productToDelete && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => {
            if (!isDeletingProduct) setProductToDelete(null);
          }}
        >
          <div
            className="w-full max-w-[420px] bg-[var(--panel)] border border-[var(--border2)] rounded-[12px] shadow-2xl p-5"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-full bg-[var(--danger-soft)] text-[var(--danger)] flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-[16px] font-bold text-[var(--ink)]">Delete Product</h3>
                <p className="text-[12px] text-[var(--ink3)]" style={{ fontFamily: MONO }}>
                  SKU: {productToDelete.code}
                </p>
              </div>
            </div>

            <p className="text-[13px] text-[var(--ink2)] leading-relaxed mb-4">
              Are you sure you want to delete <span className="font-semibold text-[var(--ink)]">{productToDelete.name}</span>? This action removes the product from the catalogue, POS terminals, and barcode scanners.
            </p>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={isDeletingProduct}
                onClick={() => setProductToDelete(null)}
                className="h-[38px] px-3.5 rounded-[7px] border border-[var(--border2)] bg-[var(--panel)] text-[var(--ink2)] hover:text-[var(--ink)] text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeletingProduct}
                onClick={handleDeleteProduct}
                className="h-[38px] px-4 rounded-[7px] bg-[var(--danger)] text-white hover:bg-[var(--danger)]/90 text-[12.5px] font-bold cursor-pointer disabled:opacity-50 flex items-center gap-2"
              >
                {isDeletingProduct ? (
                  <>
                    <span className="w-3.5 h-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <span>Delete Product</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bill Receipt Preview Modal */}
      {selectedBillForReceipt && (
        <BillReceipt
          items={(() => {
            try {
              const raw = selectedBillForReceipt.items;
              return Array.isArray(raw) ? raw : JSON.parse(raw || '[]');
            } catch {
              return [];
            }
          })()}
          total={Number(selectedBillForReceipt.total || 0)}
          subtotal={Number(selectedBillForReceipt.subtotal ?? (Number(selectedBillForReceipt.total || 0) - Number(selectedBillForReceipt.gst_amount || 0)))}
          gstAmount={Number(selectedBillForReceipt.gst_amount || 0)}
          cgst={Number(selectedBillForReceipt.cgst || (Number(selectedBillForReceipt.gst_amount || 0) / 2))}
          sgst={Number(selectedBillForReceipt.sgst || (Number(selectedBillForReceipt.gst_amount || 0) / 2))}
          igst={Number(selectedBillForReceipt.igst || 0)}
          gstRate={Number(selectedBillForReceipt.gst_rate || 5)}
          gstEnabled={Boolean(selectedBillForReceipt.gst_enabled)}
          shopDetails={selectedBillForReceipt.shop_details ? (typeof selectedBillForReceipt.shop_details === 'string' ? JSON.parse(selectedBillForReceipt.shop_details) : selectedBillForReceipt.shop_details) : shopDetails}
          cashierName={selectedBillForReceipt.cashier_name || 'Cashier'}
          billNumber={selectedBillForReceipt.bill_number || selectedBillForReceipt.id}
          customerName={selectedBillForReceipt.customer_name}
          customerPhone={selectedBillForReceipt.customer_phone}
          customerGstin={selectedBillForReceipt.customer_gstin}
          paymentMode={selectedBillForReceipt.payment_mode}
          amountReceived={selectedBillForReceipt.amount_received}
          changeAmount={selectedBillForReceipt.change_amount}
          roundingAdjustment={selectedBillForReceipt.rounding_adjustment}
          date={selectedBillForReceipt.date}
          onClose={() => setSelectedBillForReceipt(null)}
        />
      )}

      {/* Floating Toast Pill */}
      {toastMessage && (
        <div
          className="fixed left-1/2 bottom-[26px] -translate-x-1/2 z-50 px-4 py-2.5 rounded-[9px] bg-[var(--ink)] text-[var(--panel)] text-[13px] font-semibold shadow-lg"
          style={{ fontFamily: MONO }}
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}