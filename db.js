'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'niloypay.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'merchant',
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS api_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    label TEXT NOT NULL,
    api_key TEXT NOT NULL UNIQUE,
    default_webhook_url TEXT DEFAULT '',
    default_redirect_url TEXT DEFAULT '',
    allowed_domain TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
    request_count INTEGER NOT NULL DEFAULT 0,
    last_used_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS payment_methods (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    bn_name TEXT NOT NULL,
    account_number TEXT NOT NULL,
    account_type TEXT NOT NULL DEFAULT 'Personal (Send Money)',
    ussd_code TEXT NOT NULL DEFAULT '',
    instructions TEXT NOT NULL DEFAULT '',
    logo_color TEXT NOT NULL DEFAULT '#059669',
    fee_percent REAL NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS payment_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    amount REAL NOT NULL DEFAULT 0,
    allow_custom_amount INTEGER NOT NULL DEFAULT 0,
    redirect_url TEXT DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    views_count INTEGER NOT NULL DEFAULT 0,
    paid_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS invoices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_id TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL,
    api_key_id INTEGER,
    payment_link_id INTEGER,
    full_name TEXT NOT NULL DEFAULT 'Customer',
    email TEXT NOT NULL DEFAULT '',
    phone TEXT DEFAULT '',
    amount REAL NOT NULL,
    fee REAL NOT NULL DEFAULT 0,
    charged_amount REAL NOT NULL,
    currency TEXT NOT NULL DEFAULT 'BDT',
    metadata_json TEXT NOT NULL DEFAULT '{}',
    redirect_url TEXT DEFAULT '',
    cancel_url TEXT DEFAULT '',
    webhook_url TEXT DEFAULT '',
    payment_method TEXT DEFAULT '',
    sender_number TEXT DEFAULT '',
    transaction_id TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'PENDING',
    verified_by TEXT DEFAULT '',
    sms_log_id INTEGER,
    note TEXT DEFAULT '',
    expires_at TEXT,
    paid_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status);
  CREATE INDEX IF NOT EXISTS idx_invoices_trx ON invoices(transaction_id);
  CREATE INDEX IF NOT EXISTS idx_invoices_user ON invoices(user_id);

  CREATE TABLE IF NOT EXISTS sms_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    provider TEXT NOT NULL DEFAULT 'unknown',
    sender_address TEXT DEFAULT '',
    raw_message TEXT NOT NULL,
    parsed_trx_id TEXT DEFAULT '',
    parsed_amount REAL,
    parsed_sender_number TEXT DEFAULT '',
    device_name TEXT DEFAULT '',
    sim_slot TEXT DEFAULT '',
    matched_invoice_id TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'UNMATCHED',
    received_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_sms_trx ON sms_logs(parsed_trx_id);
  CREATE INDEX IF NOT EXISTS idx_sms_status ON sms_logs(status);

  CREATE TABLE IF NOT EXISTS webhook_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_id TEXT NOT NULL,
    url TEXT NOT NULL,
    status_code INTEGER DEFAULT 0,
    response_body TEXT DEFAULT '',
    attempt INTEGER NOT NULL DEFAULT 1,
    success INTEGER NOT NULL DEFAULT 0,
    payload_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_webhook_invoice ON webhook_logs(invoice_id);

  CREATE TABLE IF NOT EXISTS subscription_plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    bn_name TEXT NOT NULL,
    billing_group TEXT NOT NULL DEFAULT 'monthly',
    tier_style TEXT NOT NULL DEFAULT 't0',
    icon TEXT NOT NULL DEFAULT '🚀',
    subtitle TEXT DEFAULT '',
    duration_days INTEGER NOT NULL,
    price REAL NOT NULL,
    original_price REAL NOT NULL DEFAULT 0,
    badge TEXT DEFAULT '',
    is_popular INTEGER NOT NULL DEFAULT 0,
    max_api_keys INTEGER NOT NULL DEFAULT 0,
    max_devices INTEGER NOT NULL DEFAULT 1,
    features_json TEXT NOT NULL DEFAULT '[]',
    active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    plan_code TEXT NOT NULL,
    plan_name TEXT NOT NULL,
    duration_days INTEGER NOT NULL,
    amount REAL NOT NULL DEFAULT 0,
    invoice_id TEXT DEFAULT '',
    starts_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions(user_id);
`);

// Safe migration for existing SQLite databases missing user/plan columns
const userCols = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
if (!userCols.has('plan_code')) {
  db.exec("ALTER TABLE users ADD COLUMN plan_code TEXT NOT NULL DEFAULT 'free'");
}
if (!userCols.has('plan_name')) {
  db.exec("ALTER TABLE users ADD COLUMN plan_name TEXT NOT NULL DEFAULT 'Free'");
}
if (!userCols.has('plan_expires_at')) {
  db.exec("ALTER TABLE users ADD COLUMN plan_expires_at TEXT DEFAULT ''");
}
if (!userCols.has('subscription_status')) {
  db.exec("ALTER TABLE users ADD COLUMN subscription_status TEXT NOT NULL DEFAULT 'inactive'");
}

const planCols = new Set(db.prepare('PRAGMA table_info(subscription_plans)').all().map((c) => c.name));
if (!planCols.has('billing_group')) {
  db.exec("ALTER TABLE subscription_plans ADD COLUMN billing_group TEXT NOT NULL DEFAULT 'monthly'");
}
if (!planCols.has('tier_style')) {
  db.exec("ALTER TABLE subscription_plans ADD COLUMN tier_style TEXT NOT NULL DEFAULT 't0'");
}
if (!planCols.has('icon')) {
  db.exec("ALTER TABLE subscription_plans ADD COLUMN icon TEXT NOT NULL DEFAULT '🚀'");
}
if (!planCols.has('subtitle')) {
  db.exec("ALTER TABLE subscription_plans ADD COLUMN subtitle TEXT DEFAULT ''");
}
if (!planCols.has('original_price')) {
  db.exec("ALTER TABLE subscription_plans ADD COLUMN original_price REAL NOT NULL DEFAULT 0");
}
if (!planCols.has('is_popular')) {
  db.exec("ALTER TABLE subscription_plans ADD COLUMN is_popular INTEGER NOT NULL DEFAULT 0");
}
if (!planCols.has('max_devices')) {
  db.exec("ALTER TABLE subscription_plans ADD COLUMN max_devices INTEGER NOT NULL DEFAULT 1");
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  const parts = String(storedHash || '').split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function generateApiKey(prefix = 'np_live') {
  return `${prefix}_${crypto.randomBytes(20).toString('hex')}`;
}

function generateSmsToken() {
  return `sms_${crypto.randomBytes(18).toString('hex')}`;
}

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const out = {};
  for (const r of rows) {
    out[r.key] = r.value;
  }
  return out;
}

function setSetting(key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value ?? ''));
}

function seedInitialData() {
  const defaults = {
    brand_name: 'NiloyPay',
    brand_tagline: 'অটো পেমেন্ট ভেরিফিকেশন গেটওয়ে',
    accent_color: '#4f46e5',
    support_whatsapp: '01752933968',
    support_telegram: 'https://t.me/NiloyPaySupport',
    support_email: 'support@niloypay.shop',
    verification_mode: 'sms_auto', // sms_auto | manual | instant_auto
    sms_webhook_token: process.env.SMS_WEBHOOK_TOKEN || generateSmsToken(),
    invoice_expiry_minutes: '30',
    amount_tolerance: '1',
    allow_registration: '1',
    require_active_plan: '1',
  };

  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
  );
  for (const [k, v] of Object.entries(defaults)) {
    insertSetting.run(k, v);
  }

  // Seed default Admin user
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@niloypay.shop').toLowerCase();
  const adminPass = process.env.ADMIN_PASSWORD || 'admin123';
  let admin = db.prepare('SELECT * FROM users WHERE role = ? LIMIT 1').get('admin');
  if (!admin) {
    const res = db
      .prepare(
        "INSERT INTO users (name, email, password_hash, role, plan_code, plan_name, subscription_status) VALUES (?, ?, ?, 'admin', 'admin_unlimited', 'Admin Unlimited', 'active')"
      )
      .run('NiloyPay Admin', adminEmail, hashPassword(adminPass));
    admin = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(res.lastInsertRowid));
  } else if (admin.subscription_status !== 'active') {
    db.prepare(
      "UPDATE users SET plan_code = 'admin_unlimited', plan_name = 'Admin Unlimited', subscription_status = 'active' WHERE id = ?"
    ).run(admin.id);
  }

  // Seed YourPay-style tiered plans across Free Trial, 1 Month, 6 Months, and 1 Year
  const existingPlans = db.prepare('SELECT code FROM subscription_plans').all().map((r) => r.code);
  const needsReseed =
    existingPlans.length === 0 ||
    (existingPlans.length === 3 &&
      existingPlans.includes('monthly') &&
      existingPlans.includes('half_yearly') &&
      existingPlans.includes('yearly'));

  if (needsReseed) {
    db.exec('DELETE FROM subscription_plans');
    const insertPlan = db.prepare(`
      INSERT INTO subscription_plans (
        code, name, bn_name, billing_group, tier_style, icon, subtitle,
        duration_days, price, original_price, badge, is_popular,
        max_api_keys, max_devices, features_json, active, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);

    // 0. Always-visible Free Trial
    insertPlan.run(
      'free_trial',
      'Free Trial',
      'ফ্রি ট্রায়াল',
      'trial',
      'trial',
      '🎁',
      'টাকা না দিয়েই চালিয়ে দেখুন।',
      1,
      0,
      0,
      '',
      0,
      1,
      1,
      JSON.stringify([
        'পুরো সিস্টেম চালিয়ে দেখার সুযোগ',
        'একবারই নেওয়া যায়',
      ]),
      0
    );

    // 1. 1-MONTH (Monthly) Tiers
    insertPlan.run(
      'monthly_silver',
      'Monthly Silver',
      'Monthly Silver',
      'monthly',
      't0',
      '🚀',
      '1 Brand · 1 Device',
      30,
      100,
      150,
      '',
      0,
      1,
      1,
      JSON.stringify([
        '1 Brand',
        '1 Device',
        'আনলিমিটেড ট্রানজ্যাকশন',
        'Automatic Payment Verification',
        'Payment Links & API Support',
        'Premium Payment Page Themes',
        'Basic Support',
      ]),
      1
    );

    insertPlan.run(
      'monthly_gold',
      'Monthly Gold',
      'Monthly Gold',
      'monthly',
      't1',
      '⚡',
      '2 Brands · 2 Devices',
      30,
      150,
      200,
      'জনপ্রিয়',
      1,
      2,
      2,
      JSON.stringify([
        '2 Brands',
        '2 Devices',
        'আনলিমিটেড ট্রানজ্যাকশন',
        'Automatic Payment Verification',
        'Payment Links & API Support',
        'Premium Payment Page Themes',
        'Priority Support',
      ]),
      2
    );

    insertPlan.run(
      'monthly_platinum',
      'Monthly Platinum',
      'Monthly Platinum',
      'monthly',
      't2',
      '👑',
      '3 Brands · 3 Devices',
      30,
      200,
      250,
      '',
      0,
      3,
      3,
      JSON.stringify([
        '3 Brands',
        '3 Devices',
        'আনলিমিটেড ট্রানজ্যাকশন',
        'Automatic Payment Verification',
        'Payment Links & API Support',
        'Premium Payment Page Themes',
        'Priority Support',
      ]),
      3
    );

    // 2. 6-MONTH (Half-Yearly) Tiers
    insertPlan.run(
      'half_silver',
      '6 Months Silver',
      '6 Months Silver',
      'half_yearly',
      't0',
      '🚀',
      '1 Brand · 1 Device',
      180,
      499,
      600,
      '',
      0,
      1,
      1,
      JSON.stringify([
        '1 Brand',
        '1 Device',
        'আনলিমিটেড ট্রানজ্যাকশন',
        'Automatic Payment Verification',
        'Payment Links & API Support',
        'Premium Payment Page Themes',
        'Basic Support',
      ]),
      4
    );

    insertPlan.run(
      'half_gold',
      '6 Months Gold',
      '6 Months Gold',
      'half_yearly',
      't1',
      '⚡',
      '3 Brands · 3 Devices',
      180,
      749,
      900,
      'জনপ্রিয়',
      1,
      3,
      3,
      JSON.stringify([
        '3 Brands',
        '3 Devices',
        'আনলিমিটেড ট্রানজ্যাকশন',
        'Transaction ID Verification',
        'Payment Links & API Support',
        'Premium Payment Page Themes',
        'Priority Support',
      ]),
      5
    );

    insertPlan.run(
      'half_platinum',
      '6 Months Platinum',
      '6 Months Platinum',
      'half_yearly',
      't2',
      '👑',
      '5 Brands · 5 Devices',
      180,
      999,
      1200,
      '',
      0,
      5,
      5,
      JSON.stringify([
        '5 Brands',
        '5 Devices',
        'আনলিমিটেড ট্রানজ্যাকশন',
        'Automatic Payment Verification',
        'Payment Links & API Support',
        'Premium Payment Page Themes',
        'Priority Support',
      ]),
      6
    );

    // 3. 1-YEAR (Yearly) Tiers
    insertPlan.run(
      'yearly_silver',
      'Yearly Silver',
      'Yearly Silver',
      'yearly',
      't0',
      '🚀',
      '1 Brand · 1 Device',
      365,
      999,
      1200,
      '',
      0,
      1,
      1,
      JSON.stringify([
        '1 Brand',
        '1 Device',
        'আনলিমিটেড ট্রানজ্যাকশন',
        'Automatic Payment Verification',
        'Payment Links & API Support',
        'Premium Payment Page Themes',
        'Basic Support',
      ]),
      7
    );

    insertPlan.run(
      'yearly_gold',
      'Yearly Gold',
      'Yearly Gold',
      'yearly',
      't1',
      '⚡',
      '3 Brands · 3 Devices',
      365,
      1499,
      1999,
      'জনপ্রিয়',
      1,
      3,
      3,
      JSON.stringify([
        '3 Brands',
        '3 Devices',
        'আনলিমিটেড ট্রানজ্যাকশন',
        'Unlimited Transactions',
        'Transaction ID Verification',
        'Payment Links & API',
        'Priority Support',
      ]),
      8
    );

    insertPlan.run(
      'yearly_platinum',
      'Yearly Platinum',
      'Yearly Platinum',
      'yearly',
      't2',
      '👑',
      '5 Brands · 5 Devices',
      365,
      1999,
      2499,
      '',
      0,
      0,
      5,
      JSON.stringify([
        '5 Brands (Unlimited API Keys)',
        '5 Devices',
        'আনলিমিটেড ট্রানজ্যাকশন',
        'Automatic Payment Verification',
        'Payment Links & API Support',
        'Premium Payment Page Themes',
        'Priority Support',
      ]),
      9
    );
  }

  // Seed Bangladeshi MFS + Binance Pay payment methods
  const methodCount = db.prepare('SELECT COUNT(*) AS cnt FROM payment_methods').get().cnt;
  if (methodCount === 0) {
    const insertMethod = db.prepare(`
      INSERT INTO payment_methods (
        code, display_name, bn_name, account_number, account_type,
        ussd_code, instructions, logo_color, fee_percent, active, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertMethod.run(
      'bkash',
      'bKash',
      'বিকাশ',
      '01752933968',
      'Personal (Send Money)',
      '*247#',
      'বিকাশ অ্যাপ অথবা *247# ডায়াল করে "Send Money" সিলেক্ট করুন। সঠিক টাকা পাঠিয়ে নিচে আপনার TrxID বসিয়ে ভেরিফাই করুন।',
      '#E2136E',
      0,
      1,
      1
    );

    insertMethod.run(
      'nagad',
      'Nagad',
      'নগদ',
      '01752933968',
      'Personal (Send Money)',
      '*167#',
      'নগদ অ্যাপ অথবা *167# ডায়াল করে "Send Money" করুন। কনফার্মেশন SMS থেকে TxnID কপি করে নিচে দিন।',
      '#EC1C24',
      0,
      1,
      2
    );

    insertMethod.run(
      'rocket',
      'Rocket',
      'রকেট',
      '01752933968',
      'Personal (Send Money)',
      '*322#',
      'রকেট অ্যাপ বা *322# ব্যবহার করে Send Money সম্পন্ন করুন এবং SMS-এ পাওয়া TxnId নিচে সাবমিট করুন।',
      '#8C3494',
      0,
      1,
      3
    );

    insertMethod.run(
      'upay',
      'Upay',
      'উপায়',
      '01752933968',
      'Personal (Send Money)',
      '*268#',
      'উপায় অ্যাপ বা *268# ডায়াল করে Send Money করুন এবং TrxID নিচে বসিয়ে ভেরিফাই করুন।',
      '#0066B3',
      0,
      1,
      4
    );
  }

  // Ensure Binance Pay method is available (matches YourPay payment methods)
  const hasBinance = db.prepare("SELECT id FROM payment_methods WHERE code = 'binance'").get();
  if (!hasBinance) {
    db.prepare(`
      INSERT INTO payment_methods (
        code, display_name, bn_name, account_number, account_type,
        ussd_code, instructions, logo_color, fee_percent, active, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'binance',
      'Binance Pay',
      'বাইনান্স পে',
      '782940125',
      'Binance Pay ID (USDT)',
      'Binance App',
      'Binance অ্যাপ থেকে Pay অপশনে গিয়ে নিচের Binance Pay ID-তে সমপরিমাণ USDT পাঠিয়ে Order ID / TxID সাবমিট করুন।',
      '#D97706',
      0,
      1,
      5
    );
  }

  // Seed default API key for admin
  const keyCount = db.prepare('SELECT COUNT(*) AS cnt FROM api_keys').get().cnt;
  if (keyCount === 0 && admin) {
    db.prepare(`
      INSERT INTO api_keys (user_id, label, api_key, default_webhook_url, default_redirect_url, allowed_domain)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      admin.id,
      'Niloy Mods / Primary Store',
      generateApiKey('np_live'),
      '',
      '',
      ''
    );
  }

  // Seed a sample payment link
  const linkCount = db.prepare('SELECT COUNT(*) AS cnt FROM payment_links').get().cnt;
  if (linkCount === 0 && admin) {
    db.prepare(`
      INSERT INTO payment_links (slug, user_id, title, description, amount, allow_custom_amount, redirect_url, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1)
    `).run(
      'quick-pay',
      admin.id,
      'Quick Payment — NiloyPay',
      'বিকাশ, নগদ, রকেট, উপায় বা বাইনান্স পে-র মাধ্যমে দ্রুত ও নিরাপদ পেমেন্ট সম্পন্ন করুন।',
      250,
      1,
      ''
    );
  }
}

seedInitialData();

function getPlans({ onlyActive = false } = {}) {
  const sql = onlyActive
    ? 'SELECT * FROM subscription_plans WHERE active = 1 ORDER BY sort_order ASC'
    : 'SELECT * FROM subscription_plans ORDER BY sort_order ASC';
  return db
    .prepare(sql)
    .all()
    .map((p) => {
      let features = [];
      try {
        features = JSON.parse(p.features_json || '[]');
      } catch {
        features = [];
      }
      return {
        ...p,
        price: Number(p.price || 0),
        original_price: Number(p.original_price || 0),
        duration_days: Number(p.duration_days || 30),
        max_api_keys: Number(p.max_api_keys || 0),
        max_devices: Number(p.max_devices || 1),
        is_popular: Boolean(p.is_popular),
        active: Boolean(p.active),
        features,
      };
    });
}

function getUserPlanInfo(user) {
  if (!user) {
    return {
      active: false,
      is_admin: false,
      plan_code: 'free',
      plan_name: 'Free',
      expires_at: '',
      days_remaining: 0,
      max_api_keys: 1,
    };
  }
  if (user.role === 'admin') {
    return {
      active: true,
      is_admin: true,
      plan_code: 'admin_unlimited',
      plan_name: 'Admin Unlimited',
      expires_at: '',
      days_remaining: 99999,
      max_api_keys: 0,
    };
  }

  const expMs = user.plan_expires_at ? new Date(user.plan_expires_at).getTime() : 0;
  const now = Date.now();
  const isActive = user.subscription_status === 'active' && expMs > now;
  const daysRemaining = isActive ? Math.max(1, Math.ceil((expMs - now) / (86400 * 1000))) : 0;

  let maxApiKeys = 1;
  if (isActive && user.plan_code) {
    const planRow = db
      .prepare('SELECT max_api_keys FROM subscription_plans WHERE code = ?')
      .get(user.plan_code);
    if (planRow) maxApiKeys = Number(planRow.max_api_keys || 0);
  }

  return {
    active: isActive,
    is_admin: false,
    plan_code: user.plan_code || 'free',
    plan_name: user.plan_name || 'Free',
    expires_at: user.plan_expires_at || '',
    days_remaining: daysRemaining,
    max_api_keys: maxApiKeys,
  };
}

function activateUserSubscription({ userId, planCode, planName, durationDays, amount = 0, invoiceId = '' }) {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!user) throw new Error('User not found');

  const days = Math.max(1, Number(durationDays || 30));
  const now = Date.now();
  const currentExpMs = user.plan_expires_at ? new Date(user.plan_expires_at).getTime() : 0;
  // Stack duration cleanly if user is renewing an already-active plan
  const baseMs = user.subscription_status === 'active' && currentExpMs > now ? currentExpMs : now;
  const startsAt = new Date(baseMs).toISOString();
  const expiresAt = new Date(baseMs + days * 86400 * 1000).toISOString();

  db.prepare(`
    UPDATE users
    SET plan_code = ?,
        plan_name = ?,
        plan_expires_at = ?,
        subscription_status = 'active'
    WHERE id = ?
  `).run(planCode, planName, expiresAt, userId);

  db.prepare(`
    INSERT INTO subscriptions (user_id, plan_code, plan_name, duration_days, amount, invoice_id, starts_at, expires_at, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')
  `).run(userId, planCode, planName, days, Number(amount || 0), String(invoiceId || ''), startsAt, expiresAt);

  return db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
}

function revokeUserSubscription(userId) {
  db.prepare(`
    UPDATE users
    SET plan_code = 'free',
        plan_name = 'Free',
        plan_expires_at = '',
        subscription_status = 'inactive'
    WHERE id = ? AND role != 'admin'
  `).run(userId);
  db.prepare("UPDATE subscriptions SET status = 'CANCELLED' WHERE user_id = ? AND status = 'ACTIVE'").run(userId);
}

module.exports = {
  db,
  DB_PATH,
  hashPassword,
  verifyPassword,
  generateApiKey,
  generateSmsToken,
  getSettings,
  setSetting,
  getPlans,
  getUserPlanInfo,
  activateUserSubscription,
  revokeUserSubscription,
};
