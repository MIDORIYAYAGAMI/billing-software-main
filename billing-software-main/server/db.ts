import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import bcrypt from 'bcryptjs';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Read active sector from file
export function getActiveSector(): string {
  try {
    const sectorFile = path.join(__dirname, '..', 'active_sector.txt');
    if (fs.existsSync(sectorFile)) {
      const savedSector = fs.readFileSync(sectorFile, 'utf-8').trim();
      return savedSector === 'retail' ? savedSector : 'retail';
    }
  } catch (e) { }
  return 'retail';
}

export function getDbPath(sector: string): string {
  const sec = sector === 'retail' ? sector : 'retail';
  // In packaged Electron offline builds, DB_PATH points to userData directory
  // (e.g. %APPDATA%/NexusFlow POS/retail.db) so data survives app updates.
  if (process.env.DB_PATH) {
    // DB_PATH may be a full path to a specific .db file, or a directory.
    const envPath = process.env.DB_PATH;
    if (envPath.endsWith('.db')) {
      // Full path provided: replace the filename with the sector-specific name
      return path.join(path.dirname(envPath), `${sec}.db`);
    }
    // Treat as directory
    return path.join(envPath, `${sec}.db`);
  }
  return path.join(__dirname, '..', `${sec}.db`);
}

// In-memory pointer to the currently active sqlite connection
let currentDbConnection = new Database(getDbPath(getActiveSector()));
currentDbConnection.pragma('journal_mode = WAL');
currentDbConnection.pragma('foreign_keys = ON');

// Export a Proxy so that all existing modules that import `db` get redirected transparently
export const db = new Proxy({} as any, {
  get(_target, prop) {
    const activeConn = currentDbConnection;
    const val = Reflect.get(activeConn, prop);
    if (typeof val === 'function') {
      return val.bind(activeConn);
    }
    return val;
  }
});

// Swaps the active database dynamically on the fly
export function switchDatabase(sector: string) {
  try {
    currentDbConnection.close();
  } catch (e) { }

  const newPath = getDbPath(sector);
  currentDbConnection = new Database(newPath);
  currentDbConnection.pragma('journal_mode = WAL');
  currentDbConnection.pragma('foreign_keys = ON');

  // Re-initialize schema on this new database file with sector-specific seed data
  initDb(sector);
}

export function initDb(_sector?: string) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id          TEXT PRIMARY KEY,
      username    TEXT UNIQUE NOT NULL,
      email       TEXT,
      name        TEXT NOT NULL,
      role        TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      permissions TEXT DEFAULT '[]',
      phone       TEXT,
      is_active   INTEGER DEFAULT 1,
      created_at  TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chats (
      id                  TEXT PRIMARY KEY,
      sender_name         TEXT NOT NULL,
      sender_role         TEXT NOT NULL,
      ciphertext          TEXT NOT NULL,
      iv                  TEXT NOT NULL,
      timestamp           TEXT NOT NULL,
      fingerprint         TEXT NOT NULL,
      recipient_name      TEXT DEFAULT 'All',
      is_bill_transfer    INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS products (
      id                  TEXT PRIMARY KEY,
      sku                 TEXT UNIQUE,
      name                TEXT NOT NULL,
      price               REAL NOT NULL,
      category            TEXT DEFAULT 'General',
      gst_rate            REAL DEFAULT 0,
      stock               INTEGER DEFAULT 0,
      low_stock_threshold INTEGER DEFAULT 10,
      hsn_code            TEXT DEFAULT '',
      brand               TEXT DEFAULT '',
      uom                 TEXT DEFAULT 'PCS',
      purchase_price      REAL DEFAULT 0,
      wholesale_price     REAL DEFAULT 0,
      mrp                 REAL DEFAULT 0,
      discount_percent    REAL DEFAULT 0,
      batch_number        TEXT DEFAULT '',
      expiry_date         TEXT DEFAULT '',
      status              TEXT DEFAULT 'Active',
      barcode_type        TEXT DEFAULT 'EAN-13',
      moq                 INTEGER DEFAULT 1,
      distributor_price   REAL DEFAULT 0,
      image_url           TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS bills (
      id                  TEXT PRIMARY KEY,
      bill_number         TEXT UNIQUE,
      date                TEXT NOT NULL,
      cashier_id          TEXT,
      cashier_name        TEXT,
      customer_phone      TEXT,
      customer_name       TEXT,
      subtotal            REAL DEFAULT 0,
      gst_amount          REAL DEFAULT 0,
      cgst                REAL DEFAULT 0,
      sgst                REAL DEFAULT 0,
      igst                REAL DEFAULT 0,
      total               REAL NOT NULL,
      payment_mode        TEXT DEFAULT 'cash',
      amount_received     REAL,
      change_amount       REAL,
      rounding_adjustment REAL DEFAULT 0,
      points_earned       INTEGER DEFAULT 0,
      points_redeemed     INTEGER DEFAULT 0,
      items               TEXT NOT NULL,
      shop_details        TEXT,
      gst_enabled         INTEGER DEFAULT 1,
      gst_rate            REAL DEFAULT 18,
      customer_gstin      TEXT,
      pricing_tier        TEXT DEFAULT 'retail'
    );

    CREATE TABLE IF NOT EXISTS customers (
      phone         TEXT PRIMARY KEY,
      name          TEXT,
      loyalty_points INTEGER DEFAULT 0,
      total_spent   REAL DEFAULT 0,
      visit_count   INTEGER DEFAULT 0,
      last_visit    TEXT,
      outstanding_balance REAL DEFAULT 0,
      gstin         TEXT,
      credit_limit  REAL DEFAULT 50000
    );

    CREATE TABLE IF NOT EXISTS login_sessions (
      id          TEXT PRIMARY KEY,
      user_id     TEXT,
      login_time  TEXT,
      logout_time TEXT,
      duration    INTEGER
    );

    CREATE TABLE IF NOT EXISTS break_records (
      id         TEXT PRIMARY KEY,
      user_id    TEXT,
      start_time TEXT,
      end_time   TEXT,
      duration   INTEGER
    );

    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT
    );

    CREATE TABLE IF NOT EXISTS shift_records (
      id                  TEXT PRIMARY KEY,
      user_id             TEXT NOT NULL,
      user_name           TEXT NOT NULL,
      start_time          TEXT NOT NULL,
      end_time            TEXT,
      initial_cash        REAL NOT NULL,
      system_cash         REAL DEFAULT 0,
      system_upi          REAL DEFAULT 0,
      system_card         REAL DEFAULT 0,
      actual_cash         REAL,
      actual_upi          REAL,
      actual_card         REAL,
      discrepancy_cash    REAL DEFAULT 0,
      status              TEXT DEFAULT 'active',
      notes               TEXT
    );

    CREATE TABLE IF NOT EXISTS leaves (
      id          TEXT PRIMARY KEY,
      user_id     TEXT,
      user_name   TEXT,
      date        TEXT NOT NULL,
      type        TEXT NOT NULL,
      status      TEXT DEFAULT 'approved',
      reason      TEXT,
      created_at  TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS warehouses (
      id          TEXT PRIMARY KEY,
      name        TEXT UNIQUE NOT NULL,
      code        TEXT UNIQUE NOT NULL,
      address     TEXT,
      created_at  TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inventory_ledger (
      id            TEXT PRIMARY KEY,
      product_id    TEXT NOT NULL,
      warehouse_id  TEXT NOT NULL,
      change_qty    INTEGER NOT NULL,
      type          TEXT NOT NULL, -- 'purchase', 'sale', 'transfer', 'damaged', 'audit'
      reference_id  TEXT,
      notes         TEXT,
      timestamp     TEXT NOT NULL,
      FOREIGN KEY(warehouse_id) REFERENCES warehouses(id)
    );

    CREATE TABLE IF NOT EXISTS medicine_batches (
      id                    TEXT PRIMARY KEY,
      product_id            TEXT NOT NULL,
      batch_number          TEXT NOT NULL,
      expiry_date           TEXT NOT NULL, -- YYYY-MM-DD
      manufacturing_date    TEXT,
      stock_quantity        INTEGER DEFAULT 0,
      drug_license          TEXT,
      prescription_required INTEGER DEFAULT 0,
      created_at            TEXT NOT NULL,
      UNIQUE(product_id, batch_number)
    );

    CREATE TABLE IF NOT EXISTS reservations (
      id              TEXT PRIMARY KEY,
      customer_name   TEXT NOT NULL,
      customer_phone  TEXT,
      otp             TEXT NOT NULL,
      items           TEXT NOT NULL,
      subtotal        REAL NOT NULL,
      coupon_code     TEXT,
      discount_amount REAL DEFAULT 0,
      total           REAL NOT NULL,
      status          TEXT DEFAULT 'active',
      created_at      TEXT NOT NULL,
      expires_at      TEXT NOT NULL,
      accepted_at     TEXT,
      accepted_by     TEXT
    );

    CREATE TABLE IF NOT EXISTS coupons (
      id               TEXT PRIMARY KEY,
      code             TEXT NOT NULL UNIQUE,
      customer_phone   TEXT,
      discount_amount  REAL NOT NULL,
      description      TEXT,
      is_redeemed      INTEGER DEFAULT 0,
      redeemed_at      TEXT,
      redeemed_bill_id TEXT,
      created_at       TEXT NOT NULL
    );
  `);

  // Safe migrations for existing databases
  try {
    db.prepare('ALTER TABLE bills ADD COLUMN coupon_code TEXT').run();
  } catch (e) { }
  try {
    db.prepare('ALTER TABLE bills ADD COLUMN coupon_discount REAL DEFAULT 0').run();
  } catch (e) { }
  try {
    db.prepare('ALTER TABLE coupons ADD COLUMN is_redeemed INTEGER DEFAULT 0').run();
  } catch (e) { }
  try {
    db.prepare('ALTER TABLE coupons ADD COLUMN redeemed_at TEXT').run();
  } catch (e) { }
  try {
    db.prepare('ALTER TABLE coupons ADD COLUMN redeemed_bill_id TEXT').run();
  } catch (e) { }

  try {
    db.prepare('ALTER TABLE customers ADD COLUMN outstanding_balance REAL DEFAULT 0').run();
    console.log('✅ Added outstanding_balance column to customers table');
  } catch (e) {
    // Column already exists, safe to ignore
  }

  try {
    db.prepare("ALTER TABLE products ADD COLUMN hsn_code TEXT DEFAULT ''").run();
    console.log('✅ Added hsn_code column to products table');
  } catch (e) {
    // Column already exists, safe to ignore
  }

  // B2B Wholesale migrations
  try {
    db.prepare('ALTER TABLE customers ADD COLUMN gstin TEXT').run();
    console.log('✅ Added gstin column to customers table');
  } catch (e) { }

  try {
    db.prepare('ALTER TABLE customers ADD COLUMN credit_limit REAL DEFAULT 50000').run();
    console.log('✅ Added credit_limit column to customers table');
  } catch (e) { }

  try {
    db.prepare('ALTER TABLE reservations ADD COLUMN cancelled_at TEXT').run();
  } catch (e) { }
  try {
    db.prepare('ALTER TABLE reservations ADD COLUMN cancellation_reason TEXT').run();
  } catch (e) { }

  try {
    db.prepare('ALTER TABLE bills ADD COLUMN customer_gstin TEXT').run();
    console.log('✅ Added customer_gstin column to bills table');
  } catch (e) { }

  try {
    db.prepare('ALTER TABLE bills ADD COLUMN igst REAL DEFAULT 0').run();
    console.log('✅ Added igst column to bills table');
  } catch (e) { }

  try {
    db.prepare("ALTER TABLE bills ADD COLUMN pricing_tier TEXT DEFAULT 'retail'").run();
    console.log('✅ Added pricing_tier column to bills table');
  } catch (e) { }

  try {
    db.prepare("ALTER TABLE bills ADD COLUMN customer_email TEXT").run();
    console.log('✅ Added customer_email column to bills table');
  } catch (e) { }

  try {
    db.prepare("ALTER TABLE customers ADD COLUMN email TEXT").run();
    console.log('✅ Added email column to customers table');
  } catch (e) { }

  try {
    db.prepare("ALTER TABLE login_sessions ADD COLUMN last_active_at TEXT").run();
    console.log('✅ Added last_active_at column to login_sessions table');
  } catch (e) {
    // Column already exists, safe to ignore
  }

  try {
    db.prepare("ALTER TABLE login_sessions ADD COLUMN device_type TEXT DEFAULT 'desktop'").run();
    console.log('✅ Added device_type column to login_sessions table');
  } catch (e) {
    // Column already exists, safe to ignore
  }

  try {
    db.prepare("ALTER TABLE login_sessions ADD COLUMN is_attendance INTEGER DEFAULT 1").run();
    console.log('✅ Added is_attendance column to login_sessions table');
  } catch (e) {
    // Column already exists, safe to ignore
  }

  // Indian Retail & Wholesale Billing Product Rules Migration
  const columnsToAdd = [
    { name: 'brand', type: 'TEXT DEFAULT \'\'' },
    { name: 'uom', type: 'TEXT DEFAULT \'PCS\'' },
    { name: 'purchase_price', type: 'REAL DEFAULT 0' },
    { name: 'wholesale_price', type: 'REAL DEFAULT 0' },
    { name: 'mrp', type: 'REAL DEFAULT 0' },
    { name: 'discount_percent', type: 'REAL DEFAULT 0' },
    { name: 'batch_number', type: 'TEXT DEFAULT \'\'' },
    { name: 'expiry_date', type: 'TEXT DEFAULT \'\'' },
    { name: 'status', type: 'TEXT DEFAULT \'Active\'' },
    { name: 'barcode_type', type: 'TEXT DEFAULT \'EAN-13\'' },
    { name: 'moq', type: 'INTEGER DEFAULT 1' },
    { name: 'distributor_price', type: 'REAL DEFAULT 0' },
    { name: 'image_url', type: 'TEXT DEFAULT \'\'' }
  ];

  for (const col of columnsToAdd) {
    try {
      db.prepare(`ALTER TABLE products ADD COLUMN ${col.name} ${col.type}`).run();
      console.log(`✅ Added ${col.name} column to products table`);
    } catch (e: any) {
      // Column already exists, safe to ignore
    }
  }

  // ── Seed default users ──────────────────────────────────────────────────────
  const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  if (userCount === 0) {
    const ins = db.prepare(
      'INSERT INTO users VALUES (?,?,?,?,?,?,?,?,?,?)'
    );
    const allPerms = JSON.stringify([
      'access_billing', 'edit_product_price', 'delete_bill_items',
      'apply_discounts', 'view_analytics', 'access_inventory',
      'view_transaction_history', 'generate_reports', 'access_settings', 'manage_employees'
    ]);
    const empPerms = JSON.stringify([
      'access_billing', 'edit_product_price', 'delete_bill_items', 'apply_discounts'
    ]);
    const now = new Date().toISOString();
    ins.run('owner_1', 'owner', 'owner@retailpos.com', 'Store Owner', 'owner', bcrypt.hashSync('owner123', 10), allPerms, null, 1, now);
    ins.run('coowner_1', 'coowner', 'coowner@retailpos.com', 'Co-Owner Partner', 'co-owner', bcrypt.hashSync('coowner123', 10), allPerms, null, 1, now);
    ins.run('emp_1', 'employee', 'employee@retailpos.com', 'John Cashier', 'employee', bcrypt.hashSync('employee123', 10), empPerms, null, 1, now);
    console.log('✅ Default accounts seeded (owner / coowner / employee)');
  }

  // Ensure permanent developer account exists with ID 'developer' and password '251004'
  const devCount = (db.prepare("SELECT COUNT(*) as c FROM users WHERE username = 'developer'").get() as { c: number }).c;
  if (devCount === 0) {
    const ins = db.prepare('INSERT INTO users VALUES (?,?,?,?,?,?,?,?,?,?)');
    const allPerms = JSON.stringify([
      'access_billing', 'edit_product_price', 'delete_bill_items',
      'apply_discounts', 'view_analytics', 'access_inventory',
      'view_transaction_history', 'generate_reports', 'access_settings', 'manage_employees'
    ]);
    const now = new Date().toISOString();
    ins.run('dev_1', 'developer', 'developer@retailpos.com', 'Developer Account', 'owner', bcrypt.hashSync('251004', 10), allPerms, null, 1, now);
    console.log('✅ Permanent developer account seeded (developer / 251004)');
  }

  // ── Seed default products — SHERIF GARMENTS APPAREL & RETAIL ────────────
  const prodCount = (db.prepare('SELECT COUNT(*) as c FROM products').get() as { c: number }).c;
  if (prodCount === 0) {
    const ins = db.prepare('INSERT INTO products (id, sku, name, price, category, gst_rate, stock, low_stock_threshold, hsn_code, brand, uom, purchase_price, mrp, wholesale_price, moq) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');

    const combinedProducts: any[][] = [
      ['prod_1792350228605', '10001', 'CASUAL SHIRT', 899, 'Shirts', 5, 50, 10, '6205', 'Sherif Garments', 'PCS', 550, 1299, 720, 5],
      ['prod_1792437671575', '1002', 'FORMAL PANT', 1199, 'Trousers', 5, 45, 8, '6203', 'Sherif Garments', 'PCS', 750, 1699, 950, 5],
      ['prod_garm_jeans_01', 'GARM-JEANS-01', 'Men Slim Fit Denim Jeans', 1399, 'Jeans', 5, 60, 12, '6203', 'Sherif Garments', 'PCS', 850, 1899, 1100, 4],
      ['prod_garm_kurti_01', 'GARM-KURTI-01', 'Women Embroidered Cotton Kurti', 799, 'Ethnic Wear', 5, 40, 10, '6204', 'Sherif Garments', 'PCS', 480, 1199, 640, 6],
      ['prod_garm_saree_01', 'GARM-SAREE-01', 'Traditional Kanjivaram Art Silk Saree', 2499, 'Sarees', 5, 25, 5, '5208', 'Sherif Garments', 'PCS', 1600, 3499, 2000, 2],
      ['prod_garm_tshirt_01', 'GARM-TSHIRT-01', 'Kids Bio-Washed Graphic T-Shirt', 399, 'Kids', 5, 80, 15, '6109', 'Sherif Garments', 'PCS', 220, 599, 310, 8],
      ['prod_garm_fabric_01', 'GARM-FABRIC-01', 'Pure Cotton Suiting Fabric (2.5m)', 650, 'Fabrics', 5, 35, 8, '5208', 'Sherif Garments', 'MTR', 400, 850, 510, 5],
      ['prod_garm_belt_01', 'GARM-BELT-01', 'Classic Genuine Leather Belt', 499, 'Accessories', 18, 30, 6, '4203', 'Sherif Garments', 'PCS', 280, 699, 380, 6],
    ];

    for (const p of combinedProducts) ins.run(...p);
    console.log(`✅ Seeded ${combinedProducts.length} Garments products into database`);
  }

  // ── Seed default warehouses ──────────────────────────────────────────────────
  const whCount = (db.prepare('SELECT COUNT(*) as c FROM warehouses').get() as { c: number }).c;
  if (whCount === 0) {
    const insWh = db.prepare('INSERT INTO warehouses (id, name, code, address, created_at) VALUES (?,?,?,?,?)');
    const now = new Date().toISOString();

    const warehousesList: any[][] = [
      ['wh_main', 'Main Store Floor', 'WH-MAIN', '14, 3rd Cross, Malleswaram', now],
      ['wh_cold', 'Apparel Stockroom & Storage', 'WH-STOCK', 'Main Store, Rear Floor', now],
      ['wh_depot', 'Wholesale Bulk Supply Depot', 'WH-DEPOT', 'Building 4B, Southern Logistics Hub', now],
    ];

    for (const w of warehousesList) insWh.run(...w);
    console.log(`✅ Seeded ${warehousesList.length} Garments Retail & Wholesale warehouses`);
  }

  // ── Seed default settings — GARMENTS RETAIL & WHOLESALE ────────────────────
  const insSettings = db.prepare('INSERT OR IGNORE INTO settings VALUES (?,?)');

  const defaultSettings: [string, string][] = [
    ['shopName', 'SHERIF GARMENTS'],
    ['shopAddress', 'Rayala Nagar Extension, near Koilpillai School, Ramapuram, Chennai 600089'],
    ['shopPhone', '+91 77088 00220'],
    ['shopEmail', 'contact@sherifgarments.com'],
    ['gstEnabled', 'false'],
    ['gstNumber', '33AAAAA0000A1Z5'],
    ['gstRate', '0'],
    ['roundingEnabled', 'true'],
    ['loyaltyEnabled', 'true'],
    ['loyaltyPointsPerRupee', '0.01'],
    ['loyaltyPointValue', '1'],
    ['receiptPrinterName', ''],
    ['autoOpenDrawer', 'true'],
    ['chatEnabled', 'true'],
    ['active_sector', 'retail'],
  ];

  for (const [k, v] of defaultSettings) insSettings.run(k, v);
  console.log(`✅ Seeded Garments Retail & Wholesale default settings`);

  // ── Seed default customers if empty ──────────────────────────────────────
  const custCount = (db.prepare('SELECT COUNT(*) as c FROM customers').get() as { c: number }).c;
  if (custCount === 0) {
    const insCust = db.prepare(`
      INSERT INTO customers (phone, name, loyalty_points, total_spent, visit_count, last_visit, outstanding_balance)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const now = new Date().toISOString();
    insCust.run('9876543210', 'Ramesh Kumar', 320, 16500, 12, now, 0);
    insCust.run('9841023456', 'Priya Sharma', 150, 8200, 6, now, 0);
    insCust.run('9790123456', 'Karthik Raj', 45, 3100, 3, now, 0);
    insCust.run('9444123456', 'Ananya Sundaram', 680, 42000, 24, now, 0);
    console.log('✅ Seeded default customers into database');
  }

  // ── Seed default coupons if empty ─────────────────────────────────────────
  const couponCount = (db.prepare('SELECT COUNT(*) as c FROM coupons').get() as { c: number }).c;
  if (couponCount === 0) {
    const insCoupon = db.prepare(`
      INSERT INTO coupons (id, code, customer_phone, discount_amount, description, is_redeemed, created_at)
      VALUES (?, ?, ?, ?, ?, 0, ?)
    `);
    const now = new Date().toISOString();
    insCoupon.run('cpn_1', 'GOLD10', '9876543210', 50, 'Gold Member Special ₹50 off', now);
    insCoupon.run('cpn_2', 'PLATINUM100', '9444123456', 100, 'Platinum Member Exclusive ₹100 discount', now);
    insCoupon.run('cpn_3', 'WELCOME100', null, 100, '₹100 Welcome Cashback Coupon', now);
    insCoupon.run('cpn_4', 'FESTIVE25', null, 25, 'Festive Season ₹25 off', now);
    console.log('✅ Seeded default coupons into database');
  }
}

export function cleanupStaleSessions(broadcast?: (data: any) => void) {
  try {
    const activeSessions = db.prepare('SELECT id, login_time, last_active_at, user_id FROM login_sessions WHERE logout_time IS NULL').all() as any[];

    const thresholdMs = 2 * 60 * 1000; // 2 minutes
    const nowMs = Date.now();

    let changed = false;
    for (const s of activeSessions) {
      const lastActiveTime = s.last_active_at ? new Date(s.last_active_at).getTime() : new Date(s.login_time).getTime();
      if (nowMs - lastActiveTime > thresholdMs) {
        const logoutTime = s.last_active_at || s.login_time;
        const loginTimeMs = new Date(s.login_time).getTime();
        const logoutTimeMs = new Date(logoutTime).getTime();
        const duration = Math.max(0, Math.round((logoutTimeMs - loginTimeMs) / 1000));

        db.prepare('UPDATE login_sessions SET logout_time = ?, duration = ? WHERE id = ?')
          .run(logoutTime, duration, s.id);
        changed = true;

        // Also end any active breaks for this user
        const activeBreak = db.prepare('SELECT * FROM break_records WHERE user_id = ? AND end_time IS NULL').get(s.user_id) as any;
        if (activeBreak) {
          const breakStartMs = new Date(activeBreak.start_time).getTime();
          const breakEndMs = new Date(logoutTime).getTime();
          const breakDuration = Math.max(0, Math.round((breakEndMs - breakStartMs) / 1000));
          db.prepare('UPDATE break_records SET end_time = ?, duration = ? WHERE id = ?')
            .run(logoutTime, breakDuration, activeBreak.id);
        }

        console.log(`[STALE SESSION] Auto-logged out user ${s.user_id} due to inactivity since ${logoutTime}`);

        if (broadcast && s.user_id !== 'dev_1') {
          broadcast({ type: 'SESSION_CHANGED', data: { userId: s.user_id } });
        }
      }
    }
    return changed;
  } catch (e: any) {
    console.error('[DATABASE] Failed to clean up stale sessions:', e.message);
    return false;
  }
}
