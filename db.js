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
    duration_days INTEGER NOT NULL,
    price REAL NOT NULL,
    badge TEXT DEFAULT '',
    max_api_keys INTEGER NOT NULL DEFAULT 0,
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

// Safe migration for existing SQLite databases missing user plan columns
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
    brand_tagline: 'Automated MFS Payment Gateway for Bangladesh',
    accent_color: '#059669',
    support_whatsapp: '01752933968',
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

  // Seed 3 Premium Subscription Plans: 1 Month, 6 Months, 1 Year
  const planCount = db.prepare('SELECT COUNT(*) AS cnt FROM subscription_plans').get().cnt;
  if (planCount === 0) {
    const insertPlan = db.prepare(`
      INSERT INTO subscription_plans (
        code, name, bn_name, duration_days, price, badge, max_api_keys, features_json, active, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);

    insertPlan.run(
      'monthly',
      '1 Month Premium',
      '১ মাস প্রিমিয়াম',
      30,
      299,
      'মাসিক প্যাক',
      2,
      JSON.stringify([
        '৩০ দিন সম্পূর্ণ প্রিমিয়াম অ্যাক্সেস',
        'bKash, Nagad, Rocket ও Upay অটো ভেরিফিকেশন',
        'সর্বোচ্চ ২টি ওয়েবসাইট / API Key',
        'Android Gateway APK অটো SMS সিঙ্ক',
        'আনলিমিটেড ট্রানজেকশন ও ০% চার্জ',
      ]),
      1
    );

    insertPlan.run(
      'half_yearly',
      '6 Months Premium',
      '৬ মাস প্রিমিয়াম',
      180,
      1499,
      'জনপ্রিয় • ১৬% সাশ্রয়',
      10,
      JSON.stringify([
        '১৮০ দিন নিরবচ্ছিন্ন প্রিমিয়াম অ্যাক্সেস',
        'সর্বোচ্চ ১০টি ওয়েবসাইট / API Key',
        'UddoktaPay v2 API ও অটো Webhook রিট্রাই',
        'আনলিমিটেড পেমেন্ট লিংক ও ইনভয়েস',
        'প্রায়োরিটি WhatsApp সাপোর্ট',
      ]),
      2
    );

    insertPlan.run(
      'yearly',
      '1 Year Premium',
      '১ বছর প্রিমিয়াম',
      365,
      2699,
      'সেরা ভ্যালু • ২৫% সাশ্রয়',
      0,
      JSON.stringify([
        '৩৬৫ দিন ফুল প্রিমিয়াম অ্যাক্সেস',
        'আনলিমিটেড ওয়েবসাইট / API Key',
        'আনলিমিটেড ট্রানজেকশন, লিংক ও Webhook',
        'Android Gateway APK + ফ্রি আপডেট',
        'ডেডিকেটেড VIP WhatsApp সাপোর্ট',
      ]),
      3
    );
  }

  // Seed 4 Bangladeshi MFS payment methods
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
      'বিকাশ, নগদ, রকেট বা উপায়ের মাধ্যমে দ্রুত ও নিরাপদ পেমেন্ট সম্পন্ন করুন।',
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
        duration_days: Number(p.duration_days || 30),
        max_api_keys: Number(p.max_api_keys || 0),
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
