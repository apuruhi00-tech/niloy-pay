'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');

const {
  db,
  hashPassword,
  generateApiKey,
  generateSmsToken,
  getSettings,
  setSetting,
  getPlans,
  getUserPlanInfo,
  activateUserSubscription,
  revokeUserSubscription,
} = require('./db');
const {
  createSession,
  buildSessionCookie,
  buildLogoutCookie,
  getSessionUser,
  destroySession,
  authenticateApiKey,
  sanitizeUser,
  verifyPassword,
} = require('./auth');
const {
  normalizeBdPhone,
  isValidBdPhone,
  isValidTrxId,
  parseIncomingSms,
} = require('./sms-parser');
const {
  formatInvoicePayload,
  sendWebhookAttempt,
  dispatchWebhookAsync,
} = require('./webhook');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.apk': 'application/vnd.android.package-archive',
};

function getOrigin(req) {
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function serveFile(res, filePath) {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheHeader = ext === '.html' ? 'no-cache' : 'public, max-age=3600';
  const headers = {
    'Content-Type': mime,
    'Cache-Control': cacheHeader,
  };
  if (ext === '.apk') {
    headers['Content-Disposition'] = `attachment; filename="${path.basename(filePath)}"`;
  }
  res.writeHead(200, headers);
  fs.createReadStream(filePath).pipe(res);
}

function readBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      const contentType = String(req.headers['content-type'] || '').toLowerCase();

      if (contentType.includes('application/x-www-form-urlencoded')) {
        const params = new URLSearchParams(raw);
        const obj = {};
        for (const [k, v] of params.entries()) obj[k] = v;
        return resolve(obj);
      }

      try {
        return resolve(JSON.parse(raw));
      } catch {
        // Fallback: try urlencoded or plain text message (for simple Android SMS apps)
        if (raw.includes('=') && !raw.includes('\n')) {
          const params = new URLSearchParams(raw);
          const obj = {};
          for (const [k, v] of params.entries()) obj[k] = v;
          if (Object.keys(obj).length > 0) return resolve(obj);
        }
        return resolve({ message: raw });
      }
    });
    req.on('error', reject);
  });
}

function generateInvoiceId() {
  const ts = Date.now().toString(36).toUpperCase();
  const rnd = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `NP-${ts}-${rnd}`;
}

function sanitizeSlug(input) {
  return String(input || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function isInvoiceExpired(invoice) {
  if (!invoice || !invoice.expires_at) return false;
  if (invoice.status === 'COMPLETED' || invoice.status === 'REFUNDED' || invoice.status === 'CANCELLED') {
    return false;
  }
  return new Date(invoice.expires_at).getTime() < Date.now();
}

function markInvoiceCompleted(invoice, { verifiedBy, smsLogId = null, paymentMethod, senderNumber, trxId }) {
  const finalMethod = paymentMethod || invoice.payment_method || 'bkash';
  const finalSender = senderNumber || invoice.sender_number || '';
  const finalTrx = (trxId || invoice.transaction_id || '').toUpperCase();

  db.prepare(`
    UPDATE invoices
    SET status = 'COMPLETED',
        verified_by = ?,
        sms_log_id = COALESCE(?, sms_log_id),
        payment_method = ?,
        sender_number = ?,
        transaction_id = ?,
        paid_at = datetime('now'),
        updated_at = datetime('now')
    WHERE id = ?
  `).run(verifiedBy, smsLogId, finalMethod, finalSender, finalTrx, invoice.id);

  if (smsLogId) {
    db.prepare(`
      UPDATE sms_logs
      SET status = 'MATCHED', matched_invoice_id = ?
      WHERE id = ?
    `).run(invoice.invoice_id, smsLogId);
  }

  if (invoice.payment_link_id) {
    db.prepare('UPDATE payment_links SET paid_count = paid_count + 1 WHERE id = ?').run(
      invoice.payment_link_id
    );
  }

  // Auto-activate merchant 1-month / 6-month / 1-year premium plan when subscription invoice completes
  try {
    const meta = JSON.parse(invoice.metadata_json || '{}');
    if (meta && meta.type === 'plan_subscription' && meta.subscriber_user_id && meta.plan_code) {
      const alreadyGranted = db
        .prepare('SELECT id FROM subscriptions WHERE invoice_id = ? LIMIT 1')
        .get(invoice.invoice_id);
      if (!alreadyGranted) {
        activateUserSubscription({
          userId: Number(meta.subscriber_user_id),
          planCode: String(meta.plan_code),
          planName: String(meta.plan_name || meta.plan_code),
          durationDays: Number(meta.duration_days || 30),
          amount: Number(invoice.amount || 0),
          invoiceId: invoice.invoice_id,
        });
      }
    }
  } catch (err) {
    console.error('[NiloyPay Plan Activation Error]', err);
  }

  dispatchWebhookAsync(invoice.invoice_id);
  return db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoice.id);
}

function createInvoiceRecord({
  userId,
  apiKeyId = null,
  paymentLinkId = null,
  fullName,
  email,
  phone = '',
  amount,
  metadata = {},
  redirectUrl = '',
  cancelUrl = '',
  webhookUrl = '',
  origin,
}) {
  const cleanAmount = Math.round(Number(amount) * 100) / 100;
  if (!Number.isFinite(cleanAmount) || cleanAmount <= 0 || cleanAmount > 5000000) {
    throw new Error('Valid amount between ৳1 and ৳5,000,000 is required');
  }

  const settings = getSettings();
  const expiryMins = Math.max(5, Math.min(1440, Number(settings.invoice_expiry_minutes || 30)));
  const expiresAt = new Date(Date.now() + expiryMins * 60 * 1000).toISOString();
  const invoiceId = generateInvoiceId();

  db.prepare(`
    INSERT INTO invoices (
      invoice_id, user_id, api_key_id, payment_link_id,
      full_name, email, phone, amount, fee, charged_amount, currency,
      metadata_json, redirect_url, cancel_url, webhook_url, status, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'BDT', ?, ?, ?, ?, 'PENDING', ?)
  `).run(
    invoiceId,
    userId,
    apiKeyId,
    paymentLinkId,
    String(fullName || 'Customer').trim().slice(0, 120),
    String(email || '').trim().slice(0, 160),
    String(phone || '').trim().slice(0, 30),
    cleanAmount,
    cleanAmount,
    JSON.stringify(metadata && typeof metadata === 'object' ? metadata : {}),
    String(redirectUrl || '').trim().slice(0, 500),
    String(cancelUrl || '').trim().slice(0, 500),
    String(webhookUrl || '').trim().slice(0, 500),
    expiresAt
  );

  const invoice = db.prepare('SELECT * FROM invoices WHERE invoice_id = ?').get(invoiceId);
  return {
    invoice,
    payment_url: `${origin}/pay/${invoiceId}`,
  };
}

function processIncomingSmsRecord({ sender, message, providerHint, deviceName, simSlot }) {
  const settings = getSettings();
  const tolerance = Math.max(0, Number(settings.amount_tolerance || 1));
  const parsed = parseIncomingSms({ sender, message, providerHint });

  // Duplicate TrxID protection on SMS logs
  if (parsed.trxId) {
    const existingSms = db
      .prepare("SELECT id, status, matched_invoice_id FROM sms_logs WHERE UPPER(parsed_trx_id) = ? AND status IN ('MATCHED', 'UNMATCHED') LIMIT 1")
      .get(parsed.trxId);
    if (existingSms) {
      const dupRes = db.prepare(`
        INSERT INTO sms_logs (
          provider, sender_address, raw_message, parsed_trx_id, parsed_amount,
          parsed_sender_number, device_name, sim_slot, matched_invoice_id, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'DUPLICATE')
      `).run(
        parsed.provider,
        parsed.senderAddress,
        parsed.rawMessage,
        parsed.trxId,
        parsed.amount,
        parsed.senderNumber,
        String(deviceName || 'Android Device').slice(0, 80),
        String(simSlot || '').slice(0, 20),
        existingSms.matched_invoice_id || ''
      );

      return {
        ok: true,
        duplicate: true,
        sms_id: Number(dupRes.lastInsertRowid),
        parsed,
        matched_invoice_id: existingSms.matched_invoice_id || null,
      };
    }
  }

  const initialStatus = parsed.parseable ? 'UNMATCHED' : 'IGNORED';
  const insertRes = db.prepare(`
    INSERT INTO sms_logs (
      provider, sender_address, raw_message, parsed_trx_id, parsed_amount,
      parsed_sender_number, device_name, sim_slot, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    parsed.provider,
    parsed.senderAddress,
    parsed.rawMessage,
    parsed.trxId,
    parsed.amount,
    parsed.senderNumber,
    String(deviceName || 'Android Device').slice(0, 80),
    String(simSlot || '').slice(0, 20),
    initialStatus
  );

  const smsId = Number(insertRes.lastInsertRowid);
  let matchedInvoice = null;

  if (parsed.parseable) {
    // Check if a SUBMITTED invoice is waiting for this exact TrxID & amount
    const candidate = db
      .prepare(
        `SELECT * FROM invoices
         WHERE status = 'SUBMITTED'
           AND UPPER(transaction_id) = ?
         ORDER BY id DESC LIMIT 1`
      )
      .get(parsed.trxId);

    if (candidate) {
      const amountMatches = Math.abs(Number(candidate.charged_amount) - Number(parsed.amount)) <= tolerance;
      const providerMatches =
        parsed.provider === 'unknown' ||
        !candidate.payment_method ||
        candidate.payment_method.toLowerCase() === parsed.provider;

      if (amountMatches && providerMatches) {
        matchedInvoice = markInvoiceCompleted(candidate, {
          verifiedBy: 'sms_auto',
          smsLogId: smsId,
          paymentMethod: candidate.payment_method || parsed.provider,
          senderNumber: candidate.sender_number || parsed.senderNumber,
          trxId: parsed.trxId,
        });
      }
    }
  }

  return {
    ok: true,
    duplicate: false,
    sms_id: smsId,
    parsed,
    status: matchedInvoice ? 'MATCHED' : initialStatus,
    matched_invoice_id: matchedInvoice ? matchedInvoice.invoice_id : null,
  };
}

function requireSession(req, res) {
  const user = getSessionUser(req);
  if (!user) {
    sendJson(res, 401, { error: 'অনুগ্রহ করে প্রথমে লগইন করুন' });
    return null;
  }
  return user;
}

function requireAdmin(req, res) {
  const user = requireSession(req, res);
  if (!user) return null;
  if (user.role !== 'admin') {
    sendJson(res, 403, { error: 'শুধুমাত্র অ্যাডমিন এই অ্যাকশনটি করতে পারবেন' });
    return null;
  }
  return user;
}

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, RT-UDDOKTAPAY-API-KEY, X-API-KEY, X-NILOYPAY-KEY, X-SMS-TOKEN'
  );
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
}

async function handleRequest(req, res) {
  const urlObj = new URL(req.url, getOrigin(req));
  const pathname = urlObj.pathname;
  const method = req.method.toUpperCase();
  const origin = getOrigin(req);

  // CORS preflight for external API calls
  if (pathname.startsWith('/api/')) {
    setCorsHeaders(res);
    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
  }

  try {
    // =========================================================================
    // 1. HEALTH & PUBLIC CONFIG
    // =========================================================================
    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, {
        status: 'ok',
        service: 'NiloyPay',
        time: new Date().toISOString(),
      });
    }

    if (method === 'GET' && pathname === '/api/public/config') {
      const settings = getSettings();
      const methods = db
        .prepare('SELECT code, display_name, bn_name, account_type, logo_color, fee_percent, active FROM payment_methods WHERE active = 1 ORDER BY sort_order ASC')
        .all();
      return sendJson(res, 200, {
        brand_name: settings.brand_name || 'NiloyPay',
        brand_tagline: settings.brand_tagline || 'অটো পেমেন্ট ভেরিফিকেশন গেটওয়ে',
        accent_color: settings.accent_color || '#4f46e5',
        support_whatsapp: settings.support_whatsapp || '',
        support_telegram: settings.support_telegram || '',
        support_email: settings.support_email || '',
        verification_mode: settings.verification_mode || 'sms_auto',
        allow_registration: settings.allow_registration === '1',
        require_active_plan: settings.require_active_plan === '1',
        methods,
      });
    }

    if (method === 'GET' && pathname === '/api/public/plans') {
      return sendJson(res, 200, {
        plans: getPlans({ onlyActive: true }),
      });
    }

    // =========================================================================
    // 2. UDDOKTAPAY / RUPANTORPAY COMPATIBLE MERCHANT API
    // =========================================================================
    if (method === 'POST' && (pathname === '/api/checkout-v2' || pathname === '/api/checkout')) {
      const apiKeyRow = authenticateApiKey(req);
      if (!apiKeyRow) {
        return sendJson(res, 401, {
          status: false,
          message: 'Invalid or missing API Key. Pass RT-UDDOKTAPAY-API-KEY or Authorization: Bearer <key>.',
        });
      }

      const settings = getSettings();
      if (settings.require_active_plan === '1' && !apiKeyRow.owner_subscription.active) {
        return sendJson(res, 402, {
          status: false,
          message: 'Active Premium subscription required. Please subscribe to 1-Month, 6-Month, or 1-Year Premium in your NiloyPay dashboard.',
        });
      }

      const body = await readBody(req);
      const amount = body.amount;
      const fullName = body.full_name || body.name || 'Customer';
      const email = body.email || '';
      const phone = body.phone || '';
      const metadata = body.metadata && typeof body.metadata === 'object' ? body.metadata : {};
      const redirectUrl = body.redirect_url || apiKeyRow.default_redirect_url || '';
      const cancelUrl = body.cancel_url || '';
      const webhookUrl = body.webhook_url || apiKeyRow.default_webhook_url || '';

      const created = createInvoiceRecord({
        userId: apiKeyRow.user_id,
        apiKeyId: apiKeyRow.id,
        fullName,
        email,
        phone,
        amount,
        metadata,
        redirectUrl,
        cancelUrl,
        webhookUrl,
        origin,
      });

      return sendJson(res, 200, {
        status: true,
        message: 'Payment Link',
        payment_url: created.payment_url,
        invoice_id: created.invoice.invoice_id,
        amount: Number(created.invoice.amount).toFixed(2),
        expires_at: created.invoice.expires_at,
      });
    }

    if (method === 'POST' && pathname === '/api/verify-payment') {
      const apiKeyRow = authenticateApiKey(req);
      if (!apiKeyRow) {
        return sendJson(res, 401, { status: 'ERROR', message: 'Invalid or missing API Key.' });
      }

      const body = await readBody(req);
      const invoiceId = String(body.invoice_id || '').trim();
      if (!invoiceId) {
        return sendJson(res, 400, { status: 'ERROR', message: 'invoice_id is required' });
      }

      const invoice = db
        .prepare('SELECT * FROM invoices WHERE invoice_id = ? AND user_id = ?')
        .get(invoiceId, apiKeyRow.user_id);

      if (!invoice) {
        return sendJson(res, 404, { status: 'ERROR', message: 'Invoice not found' });
      }

      return sendJson(res, 200, formatInvoicePayload(invoice));
    }

    // =========================================================================
    // 3. LIVE DEMO CHECKOUT & SANDBOX SMS SIMULATOR (for demo invoices only)
    // =========================================================================
    if (method === 'POST' && pathname === '/api/demo/checkout') {
      const body = await readBody(req);
      const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
      if (!admin) return sendJson(res, 500, { error: 'Gateway not initialized' });

      const amount = Math.max(10, Math.min(50000, Number(body.amount || 499)));
      const created = createInvoiceRecord({
        userId: admin.id,
        fullName: body.full_name || 'Demo Customer',
        email: body.email || 'demo@niloypay.shop',
        amount,
        metadata: { is_demo: true, product: body.product || 'NiloyPay Live Demo Order' },
        redirectUrl: `${origin}/?demo_paid=1`,
        cancelUrl: `${origin}/?demo_cancelled=1`,
        webhookUrl: '',
        origin,
      });

      return sendJson(res, 200, {
        status: true,
        invoice_id: created.invoice.invoice_id,
        payment_url: created.payment_url,
      });
    }

    if (method === 'POST' && pathname === '/api/demo/simulate-sms') {
      const body = await readBody(req);
      const invoiceId = String(body.invoice_id || '').trim();
      const invoice = db.prepare('SELECT * FROM invoices WHERE invoice_id = ?').get(invoiceId);
      if (!invoice) return sendJson(res, 404, { error: 'Invoice not found' });

      let meta = {};
      try {
        meta = JSON.parse(invoice.metadata_json || '{}');
      } catch {
        meta = {};
      }
      if (!meta.is_demo) {
        return sendJson(res, 403, { error: 'Sandbox SMS simulator is only allowed for Demo invoices' });
      }

      const provider = String(body.provider || invoice.payment_method || 'bkash').toLowerCase();
      const trxId = String(body.trx_id || invoice.transaction_id || `NP${crypto.randomBytes(4).toString('hex').toUpperCase()}`).toUpperCase();
      const senderNum = normalizeBdPhone(body.sender_number || invoice.sender_number || '01712345678');
      const amt = Number(invoice.charged_amount || invoice.amount).toFixed(2);

      let smsText = '';
      let senderAddr = 'bKash';
      if (provider === 'nagad') {
        senderAddr = 'NAGAD';
        smsText = `Money Received. Amount: Tk ${amt} Sender: ${senderNum} Ref: Demo TxnID: ${trxId} Balance: Tk 15,240.00`;
      } else if (provider === 'rocket') {
        senderAddr = '16216';
        smsText = `Tk${amt} received from A/C:${senderNum}9 Fee:Tk0.00, Your A/C Balance: Tk8,500.00 TxnId:${trxId}`;
      } else if (provider === 'upay') {
        senderAddr = 'upay';
        smsText = `You have received Tk. ${amt} from ${senderNum}. Balance is Tk. 4,500.00. TrxID: ${trxId}`;
      } else {
        senderAddr = 'bKash';
        smsText = `You have received Tk ${amt} from ${senderNum}. Ref Demo. Fee Tk 0.00. Balance Tk 24,500.00. TrxID ${trxId} at 01/01/2027 12:00`;
      }

      const result = processIncomingSmsRecord({
        sender: senderAddr,
        message: smsText,
        providerHint: provider,
        deviceName: 'Sandbox Demo Simulator',
        simSlot: 'SIM 1',
      });

      return sendJson(res, 200, {
        ...result,
        simulated_sms: smsText,
        trx_id: trxId,
        sender_number: senderNum,
      });
    }

    // =========================================================================
    // 4. ANDROID SMS FORWARDER WEBHOOK (AUTO TrxID VERIFICATION)
    // =========================================================================
    if (pathname === '/api/sms/webhook') {
      const settings = getSettings();
      const expectedToken = settings.sms_webhook_token || '';
      const body = method === 'POST' ? await readBody(req) : {};

      let providedToken =
        req.headers['x-sms-token'] ||
        req.headers['x-webhook-token'] ||
        urlObj.searchParams.get('token') ||
        body.token ||
        body.secret ||
        '';

      if (!providedToken && req.headers.authorization) {
        const m = String(req.headers.authorization).match(/^Bearer\s+(.+)$/i);
        if (m) providedToken = m[1].trim();
      }

      if (!expectedToken || String(providedToken).trim() !== expectedToken) {
        return sendJson(res, 401, {
          ok: false,
          error: 'Unauthorized SMS webhook token',
        });
      }

      if (method === 'GET') {
        return sendJson(res, 200, {
          ok: true,
          message: 'NiloyPay Android SMS Forwarder Webhook is active and authenticated.',
        });
      }

      if (method === 'POST') {
        const message =
          body.message ||
          body.text ||
          body.body ||
          body.sms ||
          body.content ||
          body.msg ||
          body.sms_body ||
          '';
        const sender =
          body.sender ||
          body.from ||
          body.address ||
          body.phone ||
          body.sender_address ||
          '';
        const deviceName = body.device || body.device_name || body.model || 'Android SMS Forwarder';
        const simSlot = body.sim || body.sim_slot || '';
        const providerHint = body.provider || '';

        if (!String(message).trim()) {
          return sendJson(res, 400, { ok: false, error: 'Missing SMS message text' });
        }

        const result = processIncomingSmsRecord({
          sender,
          message,
          providerHint,
          deviceName,
          simSlot,
        });

        return sendJson(res, 200, result);
      }
    }

    // =========================================================================
    // 5. HOSTED CHECKOUT & PAYMENT LINKS PUBLIC API
    // =========================================================================
    const invoiceGetMatch = pathname.match(/^\/api\/invoice\/([A-Za-z0-9_-]+)$/);
    if (method === 'GET' && invoiceGetMatch) {
      const invoiceId = invoiceGetMatch[1];
      const invoice = db.prepare('SELECT * FROM invoices WHERE invoice_id = ?').get(invoiceId);
      if (!invoice) return sendJson(res, 404, { error: 'ইনভয়েস পাওয়া যায়নি' });

      if (invoice.status === 'PENDING' && isInvoiceExpired(invoice)) {
        db.prepare("UPDATE invoices SET status = 'EXPIRED', updated_at = datetime('now') WHERE id = ?").run(invoice.id);
        invoice.status = 'EXPIRED';
      }

      const settings = getSettings();
      const methods = db
        .prepare('SELECT * FROM payment_methods WHERE active = 1 ORDER BY sort_order ASC')
        .all();

      let metadata = {};
      try {
        metadata = JSON.parse(invoice.metadata_json || '{}');
      } catch {
        metadata = {};
      }

      return sendJson(res, 200, {
        invoice: {
          invoice_id: invoice.invoice_id,
          full_name: invoice.full_name,
          email: invoice.email,
          amount: Number(invoice.amount),
          fee: Number(invoice.fee),
          charged_amount: Number(invoice.charged_amount),
          currency: invoice.currency,
          payment_method: invoice.payment_method,
          sender_number: invoice.sender_number,
          transaction_id: invoice.transaction_id,
          status: invoice.status,
          verified_by: invoice.verified_by,
          redirect_url: invoice.redirect_url,
          cancel_url: invoice.cancel_url,
          expires_at: invoice.expires_at,
          paid_at: invoice.paid_at,
          created_at: invoice.created_at,
          is_demo: Boolean(metadata.is_demo),
          product_label: metadata.product || metadata.purpose || '',
        },
        brand: {
          name: settings.brand_name || 'NiloyPay',
          tagline: settings.brand_tagline || '',
          accent_color: settings.accent_color || '#059669',
          support_whatsapp: settings.support_whatsapp || '',
          verification_mode: settings.verification_mode || 'sms_auto',
        },
        methods,
      });
    }

    const invoiceSubmitMatch = pathname.match(/^\/api\/invoice\/([A-Za-z0-9_-]+)\/submit$/);
    if (method === 'POST' && invoiceSubmitMatch) {
      const invoiceId = invoiceSubmitMatch[1];
      const invoice = db.prepare('SELECT * FROM invoices WHERE invoice_id = ?').get(invoiceId);
      if (!invoice) return sendJson(res, 404, { error: 'ইনভয়েস পাওয়া যায়নি' });

      if (invoice.status === 'COMPLETED') {
        return sendJson(res, 200, {
          status: 'COMPLETED',
          verified_by: invoice.verified_by,
          redirect_url: invoice.redirect_url,
          message: 'এই পেমেন্টটি ইতিমধ্যেই ভেরিফাইড হয়েছে!',
        });
      }
      if (invoice.status === 'CANCELLED' || invoice.status === 'EXPIRED' || isInvoiceExpired(invoice)) {
        return sendJson(res, 400, { error: 'এই পেমেন্ট ইনভয়েসটির মেয়াদ শেষ বা বাতিল হয়েছে।' });
      }

      const body = await readBody(req);
      const providerCode = String(body.payment_method || body.provider || '').toLowerCase().trim();
      const methodRow = db
        .prepare('SELECT * FROM payment_methods WHERE code = ? AND active = 1')
        .get(providerCode);
      if (!methodRow) {
        return sendJson(res, 400, { error: 'বৈধ একটি পেমেন্ট মেথড নির্বাচন করুন (bKash / Nagad / Rocket / Upay)' });
      }

      const senderNumber = normalizeBdPhone(body.sender_number || '');
      if (senderNumber && !isValidBdPhone(senderNumber)) {
        return sendJson(res, 400, { error: 'সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)' });
      }

      const trxId = String(body.transaction_id || body.trx_id || '').trim().toUpperCase();
      if (!isValidTrxId(trxId)) {
        return sendJson(res, 400, { error: 'সঠিক Transaction ID (TrxID) দিন (কমপক্ষে ৬ অক্ষরের অক্ষর/সংখ্যা)' });
      }

      // Duplicate TrxID protection against other invoices
      const dupInv = db
        .prepare(
          `SELECT invoice_id FROM invoices
           WHERE UPPER(transaction_id) = ?
             AND invoice_id != ?
             AND status IN ('COMPLETED', 'SUBMITTED')`
        )
        .get(trxId, invoiceId);
      if (dupInv) {
        return sendJson(res, 400, { error: 'এই Transaction ID ইতিমধ্যেই আরেকটি পেমেন্টে ব্যবহৃত হয়েছে!' });
      }

      const feePercent = Math.max(0, Number(methodRow.fee_percent || 0));
      const fee = Math.round(Number(invoice.amount) * (feePercent / 100) * 100) / 100;
      const chargedAmount = Math.round((Number(invoice.amount) + fee) * 100) / 100;

      db.prepare(`
        UPDATE invoices
        SET payment_method = ?,
            sender_number = ?,
            transaction_id = ?,
            fee = ?,
            charged_amount = ?,
            status = 'SUBMITTED',
            updated_at = datetime('now')
        WHERE id = ?
      `).run(providerCode, senderNumber, trxId, fee, chargedAmount, invoice.id);

      const updated = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoice.id);
      const settings = getSettings();
      const mode = settings.verification_mode || 'sms_auto';
      const tolerance = Math.max(0, Number(settings.amount_tolerance || 1));

      if (mode === 'instant_auto') {
        const done = markInvoiceCompleted(updated, {
          verifiedBy: 'instant_auto',
          paymentMethod: providerCode,
          senderNumber,
          trxId,
        });
        return sendJson(res, 200, {
          status: 'COMPLETED',
          verified_by: 'instant_auto',
          redirect_url: done.redirect_url,
          message: 'পেমেন্ট সফলভাবে সম্পন্ন হয়েছে!',
        });
      }

      if (mode === 'sms_auto') {
        // Check if matching SMS already arrived from Android SMS Forwarder
        const matchingSms = db
          .prepare(
            `SELECT * FROM sms_logs
             WHERE status = 'UNMATCHED'
               AND UPPER(parsed_trx_id) = ?
             ORDER BY id DESC LIMIT 1`
          )
          .get(trxId);

        if (matchingSms) {
          const amountOk = Math.abs(Number(matchingSms.parsed_amount) - chargedAmount) <= tolerance;
          const providerOk = matchingSms.provider === 'unknown' || matchingSms.provider === providerCode;
          if (amountOk && providerOk) {
            const done = markInvoiceCompleted(updated, {
              verifiedBy: 'sms_auto',
              smsLogId: matchingSms.id,
              paymentMethod: providerCode,
              senderNumber: senderNumber || matchingSms.parsed_sender_number,
              trxId,
            });
            return sendJson(res, 200, {
              status: 'COMPLETED',
              verified_by: 'sms_auto',
              redirect_url: done.redirect_url,
              message: 'অটোমেটিক SMS ভেরিফিকেশন সফল হয়েছে! পেমেন্ট সম্পন্ন।',
            });
          }
        }
      }

      return sendJson(res, 200, {
        status: 'SUBMITTED',
        verified_by: '',
        redirect_url: updated.redirect_url,
        message:
          mode === 'sms_auto'
            ? 'আপনার TrxID জমা হয়েছে। অটোমেটিক SMS কনফার্মেশনের জন্য কয়েক সেকেন্ড অপেক্ষা করুন...'
            : 'আপনার পেমেন্ট তথ্য জমা হয়েছে। অ্যাডমিন ভেরিফাই করলেই স্ট্যাটাস আপডেট হবে।',
      });
    }

    const invoiceCancelMatch = pathname.match(/^\/api\/invoice\/([A-Za-z0-9_-]+)\/cancel$/);
    if (method === 'POST' && invoiceCancelMatch) {
      const invoiceId = invoiceCancelMatch[1];
      const invoice = db.prepare('SELECT * FROM invoices WHERE invoice_id = ?').get(invoiceId);
      if (!invoice) return sendJson(res, 404, { error: 'Invoice not found' });
      if (invoice.status === 'PENDING') {
        db.prepare("UPDATE invoices SET status = 'CANCELLED', updated_at = datetime('now') WHERE id = ?").run(invoice.id);
      }
      return sendJson(res, 200, { ok: true, cancel_url: invoice.cancel_url || '/' });
    }

    const linkGetMatch = pathname.match(/^\/api\/link\/([a-zA-Z0-9_-]+)$/);
    if (method === 'GET' && linkGetMatch) {
      const slug = linkGetMatch[1].toLowerCase();
      const link = db.prepare('SELECT * FROM payment_links WHERE slug = ? AND active = 1').get(slug);
      if (!link) return sendJson(res, 404, { error: 'পেমেন্ট লিংকটি পাওয়া যায়নি বা নিষ্ক্রিয় করা হয়েছে' });

      db.prepare('UPDATE payment_links SET views_count = views_count + 1 WHERE id = ?').run(link.id);
      const settings = getSettings();
      return sendJson(res, 200, {
        link: {
          slug: link.slug,
          title: link.title,
          description: link.description,
          amount: Number(link.amount),
          allow_custom_amount: Boolean(link.allow_custom_amount),
        },
        brand: {
          name: settings.brand_name || 'NiloyPay',
          support_whatsapp: settings.support_whatsapp || '',
        },
      });
    }

    const linkCheckoutMatch = pathname.match(/^\/api\/link\/([a-zA-Z0-9_-]+)\/checkout$/);
    if (method === 'POST' && linkCheckoutMatch) {
      const slug = linkCheckoutMatch[1].toLowerCase();
      const link = db.prepare('SELECT * FROM payment_links WHERE slug = ? AND active = 1').get(slug);
      if (!link) return sendJson(res, 404, { error: 'Payment link not found' });

      const body = await readBody(req);
      const amount = link.allow_custom_amount && Number(body.amount) > 0 ? Number(body.amount) : Number(link.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        return sendJson(res, 400, { error: 'সঠিক টাকার পরিমাণ দিন' });
      }

      const created = createInvoiceRecord({
        userId: link.user_id,
        paymentLinkId: link.id,
        fullName: body.full_name || 'Customer',
        email: body.email || '',
        phone: body.phone || '',
        amount,
        metadata: { payment_link: link.slug, product: link.title },
        redirectUrl: link.redirect_url || '',
        cancelUrl: `${origin}/p/${link.slug}`,
        webhookUrl: '',
        origin,
      });

      return sendJson(res, 200, {
        ok: true,
        invoice_id: created.invoice.invoice_id,
        payment_url: created.payment_url,
      });
    }

    // =========================================================================
    // 6. AUTHENTICATION ENDPOINTS
    // =========================================================================
    if (method === 'GET' && pathname === '/api/auth/me') {
      const user = getSessionUser(req);
      return sendJson(res, 200, { user: sanitizeUser(user) });
    }

    if (method === 'POST' && pathname === '/api/auth/login') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');

      const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      if (!user || !verifyPassword(password, user.password_hash)) {
        return sendJson(res, 401, { error: 'ইমেইল অথবা পাসওয়ার্ড সঠিক নয়' });
      }
      if (user.status !== 'active') {
        return sendJson(res, 403, { error: 'আপনার অ্যাকাউন্টটি নিষ্ক্রিয় করা হয়েছে' });
      }

      const session = createSession(user.id);
      return sendJson(
        res,
        200,
        { ok: true, user: sanitizeUser(user) },
        { 'Set-Cookie': buildSessionCookie(session.token, req) }
      );
    }

    if (method === 'POST' && pathname === '/api/auth/register') {
      const settings = getSettings();
      if (settings.allow_registration !== '1') {
        return sendJson(res, 403, { error: 'নতুন মার্চেন্ট রেজিস্ট্রেশন বর্তমানে বন্ধ আছে' });
      }
      const body = await readBody(req);
      const name = String(body.name || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');

      if (name.length < 2) return sendJson(res, 400, { error: 'সঠিক নাম দিন' });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return sendJson(res, 400, { error: 'বৈধ ইমেইল ঠিকানা দিন' });
      }
      if (password.length < 6) {
        return sendJson(res, 400, { error: 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে' });
      }

      const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      if (exists) return sendJson(res, 400, { error: 'এই ইমেইল দিয়ে ইতিমধ্যেই অ্যাকাউন্ট আছে' });

      const ins = db
        .prepare("INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'merchant')")
        .run(name, email, hashPassword(password));
      const newUserId = Number(ins.lastInsertRowid);

      // Auto-create starter API key for new merchant
      db.prepare('INSERT INTO api_keys (user_id, label, api_key) VALUES (?, ?, ?)').run(
        newUserId,
        'Default Merchant Key',
        generateApiKey('np_live')
      );

      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(newUserId);
      const session = createSession(user.id);
      return sendJson(
        res,
        201,
        { ok: true, user: sanitizeUser(user) },
        { 'Set-Cookie': buildSessionCookie(session.token, req) }
      );
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      destroySession(req);
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': buildLogoutCookie() });
    }

    if (method === 'POST' && pathname === '/api/auth/password') {
      const user = requireSession(req, res);
      if (!user) return;
      const body = await readBody(req);
      const currentPassword = String(body.current_password || '');
      const newPassword = String(body.new_password || '');
      if (newPassword.length < 6) {
        return sendJson(res, 400, { error: 'নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে' });
      }
      const row = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
      if (!verifyPassword(currentPassword, row.password_hash)) {
        return sendJson(res, 400, { error: 'বর্তমান পাসওয়ার্ড মিলছে না' });
      }
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), user.id);
      return sendJson(res, 200, { ok: true, message: 'পাসওয়ার্ড সফলভাবে পরিবর্তন হয়েছে' });
    }

    // =========================================================================
    // 7. DASHBOARD & ADMIN PORTAL APIs
    // =========================================================================
    if (method === 'GET' && pathname === '/api/dashboard/overview') {
      const user = requireSession(req, res);
      if (!user) return;

      const isAdmin = user.role === 'admin';
      const whereClause = isAdmin ? '' : 'WHERE user_id = ?';
      const params = isAdmin ? [] : [user.id];

      const totals = db
        .prepare(
          `SELECT
            COUNT(*) AS total_invoices,
            SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END) AS completed_count,
            SUM(CASE WHEN status = 'SUBMITTED' THEN 1 ELSE 0 END) AS pending_review_count,
            SUM(CASE WHEN status = 'COMPLETED' THEN charged_amount ELSE 0 END) AS total_volume,
            SUM(CASE WHEN status = 'COMPLETED' AND date(paid_at) = date('now') THEN charged_amount ELSE 0 END) AS today_volume,
            SUM(CASE WHEN status = 'COMPLETED' AND verified_by = 'sms_auto' THEN 1 ELSE 0 END) AS sms_auto_count
          FROM invoices ${whereClause}`
        )
        .get(...params);

      // Last 7 days volume chart
      const chartRows = db
        .prepare(
          `SELECT date(paid_at) AS day, SUM(charged_amount) AS volume, COUNT(*) AS tx_count
           FROM invoices
           ${isAdmin ? "WHERE status = 'COMPLETED'" : "WHERE user_id = ? AND status = 'COMPLETED'"}
             AND paid_at >= datetime('now', '-6 days')
           GROUP BY date(paid_at)
           ORDER BY day ASC`
        )
        .all(...params);

      const methodStats = db
        .prepare(
          `SELECT COALESCE(NULLIF(payment_method, ''), 'unselected') AS method,
                  COUNT(*) AS count,
                  SUM(charged_amount) AS volume
           FROM invoices
           ${isAdmin ? "WHERE status = 'COMPLETED'" : "WHERE user_id = ? AND status = 'COMPLETED'"}
           GROUP BY method`
        )
        .all(...params);

      const recentInvoices = db
        .prepare(`SELECT * FROM invoices ${whereClause} ORDER BY id DESC LIMIT 10`)
        .all(...params);

      const smsSummary = isAdmin
        ? db
            .prepare(
              `SELECT
                COUNT(*) AS total_sms,
                SUM(CASE WHEN status = 'MATCHED' THEN 1 ELSE 0 END) AS matched_sms,
                SUM(CASE WHEN status = 'UNMATCHED' THEN 1 ELSE 0 END) AS unmatched_sms
               FROM sms_logs`
            )
            .get()
        : null;

      return sendJson(res, 200, {
        user,
        origin,
        stats: {
          total_invoices: Number(totals.total_invoices || 0),
          completed_count: Number(totals.completed_count || 0),
          pending_review_count: Number(totals.pending_review_count || 0),
          total_volume: Number(totals.total_volume || 0),
          today_volume: Number(totals.today_volume || 0),
          sms_auto_count: Number(totals.sms_auto_count || 0),
        },
        sms_summary: smsSummary,
        chart: chartRows,
        method_stats: methodStats,
        recent_invoices: recentInvoices,
      });
    }

    if (method === 'GET' && pathname === '/api/dashboard/invoices') {
      const user = requireSession(req, res);
      if (!user) return;

      const statusFilter = String(urlObj.searchParams.get('status') || '').toUpperCase().trim();
      const q = String(urlObj.searchParams.get('q') || '').trim();
      const conditions = [];
      const params = [];

      if (user.role !== 'admin') {
        conditions.push('user_id = ?');
        params.push(user.id);
      }
      if (statusFilter && statusFilter !== 'ALL') {
        conditions.push('status = ?');
        params.push(statusFilter);
      }
      if (q) {
        conditions.push('(invoice_id LIKE ? OR transaction_id LIKE ? OR sender_number LIKE ? OR full_name LIKE ? OR email LIKE ?)');
        const like = `%${q}%`;
        params.push(like, like, like, like, like);
      }

      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = db
        .prepare(`SELECT * FROM invoices ${whereSql} ORDER BY id DESC LIMIT 100`)
        .all(...params);

      return sendJson(res, 200, { invoices: rows });
    }

    if (method === 'POST' && pathname === '/api/dashboard/invoices/create') {
      const user = requireSession(req, res);
      if (!user) return;
      const body = await readBody(req);
      const created = createInvoiceRecord({
        userId: user.id,
        fullName: body.full_name || 'Customer',
        email: body.email || '',
        phone: body.phone || '',
        amount: body.amount,
        metadata: { product: body.note || 'Manual Invoice' },
        redirectUrl: body.redirect_url || '',
        webhookUrl: body.webhook_url || '',
        origin,
      });
      return sendJson(res, 201, {
        ok: true,
        invoice: created.invoice,
        payment_url: created.payment_url,
      });
    }

    const invActionMatch = pathname.match(/^\/api\/dashboard\/invoices\/([A-Za-z0-9_-]+)\/(approve|reject|refund|resend-webhook)$/);
    if (method === 'POST' && invActionMatch) {
      const user = requireSession(req, res);
      if (!user) return;
      const [, invoiceId, action] = invActionMatch;

      const invoice = db.prepare('SELECT * FROM invoices WHERE invoice_id = ?').get(invoiceId);
      if (!invoice) return sendJson(res, 404, { error: 'ইনভয়েস পাওয়া যায়নি' });
      if (user.role !== 'admin' && invoice.user_id !== user.id) {
        return sendJson(res, 403, { error: 'অ্যাক্সেস অনুমোদিত নয়' });
      }

      if (action === 'approve') {
        if (user.role !== 'admin') return sendJson(res, 403, { error: 'শুধুমাত্র অ্যাডমিন ম্যানুয়ালি অ্যাপ্রুভ করতে পারবেন' });
        const done = markInvoiceCompleted(invoice, {
          verifiedBy: 'admin_manual',
          paymentMethod: invoice.payment_method || 'bkash',
          senderNumber: invoice.sender_number || '',
          trxId: invoice.transaction_id || `ADM${Date.now().toString(36).toUpperCase()}`,
        });
        return sendJson(res, 200, { ok: true, invoice: done });
      }

      if (action === 'reject') {
        if (user.role !== 'admin') return sendJson(res, 403, { error: 'অ্যাক্সেস অনুমোদিত নয়' });
        db.prepare("UPDATE invoices SET status = 'CANCELLED', updated_at = datetime('now') WHERE id = ?").run(invoice.id);
        return sendJson(res, 200, { ok: true });
      }

      if (action === 'refund') {
        if (user.role !== 'admin') return sendJson(res, 403, { error: 'অ্যাক্সেস অনুমোদিত নয়' });
        db.prepare("UPDATE invoices SET status = 'REFUNDED', updated_at = datetime('now') WHERE id = ?").run(invoice.id);
        return sendJson(res, 200, { ok: true });
      }

      if (action === 'resend-webhook') {
        if (!invoice.webhook_url) {
          return sendJson(res, 400, { error: 'এই ইনভয়েসে কোনো Webhook URL সেট করা নেই' });
        }
        const result = await sendWebhookAttempt(invoice, 1);
        return sendJson(res, 200, { ok: true, webhook: result });
      }
    }

    // SMS Logs & Simulator (Admin only)
    if (method === 'GET' && pathname === '/api/dashboard/sms') {
      const user = requireAdmin(req, res);
      if (!user) return;
      const settings = getSettings();
      const logs = db.prepare('SELECT * FROM sms_logs ORDER BY id DESC LIMIT 100').all();
      return sendJson(res, 200, {
        sms_logs: logs,
        webhook_url: `${origin}/api/sms/webhook`,
        webhook_url_with_token: `${origin}/api/sms/webhook?token=${settings.sms_webhook_token}`,
        sms_webhook_token: settings.sms_webhook_token,
      });
    }

    if (method === 'POST' && pathname === '/api/dashboard/sms/simulate') {
      const user = requireAdmin(req, res);
      if (!user) return;
      const body = await readBody(req);
      if (!String(body.message || '').trim()) {
        return sendJson(res, 400, { error: 'SMS টেক্সট লিখুন' });
      }
      const result = processIncomingSmsRecord({
        sender: body.sender || 'bKash',
        message: body.message,
        providerHint: body.provider || '',
        deviceName: 'Admin SMS Simulator',
        simSlot: 'SIM 1',
      });
      return sendJson(res, 200, result);
    }

    const smsDelMatch = pathname.match(/^\/api\/dashboard\/sms\/(\d+)$/);
    if (method === 'DELETE' && smsDelMatch) {
      const user = requireAdmin(req, res);
      if (!user) return;
      db.prepare('DELETE FROM sms_logs WHERE id = ?').run(Number(smsDelMatch[1]));
      return sendJson(res, 200, { ok: true });
    }

    // Payment Methods (Admin)
    if (method === 'GET' && pathname === '/api/dashboard/methods') {
      const user = requireSession(req, res);
      if (!user) return;
      const methods = db.prepare('SELECT * FROM payment_methods ORDER BY sort_order ASC').all();
      return sendJson(res, 200, { methods });
    }

    const methodPutMatch = pathname.match(/^\/api\/dashboard\/methods\/([a-z0-9_-]+)$/);
    if (method === 'PUT' && methodPutMatch) {
      const user = requireAdmin(req, res);
      if (!user) return;
      const code = methodPutMatch[1].toLowerCase();
      const body = await readBody(req);
      const exists = db.prepare('SELECT * FROM payment_methods WHERE code = ?').get(code);
      if (!exists) return sendJson(res, 404, { error: 'Payment method not found' });

      db.prepare(`
        UPDATE payment_methods
        SET account_number = ?,
            account_type = ?,
            ussd_code = ?,
            instructions = ?,
            fee_percent = ?,
            active = ?
        WHERE code = ?
      `).run(
        String(body.account_number ?? exists.account_number).trim(),
        String(body.account_type ?? exists.account_type).trim(),
        String(body.ussd_code ?? exists.ussd_code).trim(),
        String(body.instructions ?? exists.instructions).trim(),
        Math.max(0, Math.min(25, Number(body.fee_percent ?? exists.fee_percent))),
        body.active ? 1 : 0,
        code
      );
      return sendJson(res, 200, { ok: true, method: db.prepare('SELECT * FROM payment_methods WHERE code = ?').get(code) });
    }

    // Payment Links
    if (method === 'GET' && pathname === '/api/dashboard/links') {
      const user = requireSession(req, res);
      if (!user) return;
      const links =
        user.role === 'admin'
          ? db.prepare('SELECT * FROM payment_links ORDER BY id DESC').all()
          : db.prepare('SELECT * FROM payment_links WHERE user_id = ? ORDER BY id DESC').all(user.id);
      return sendJson(res, 200, { links, origin });
    }

    if (method === 'POST' && pathname === '/api/dashboard/links') {
      const user = requireSession(req, res);
      if (!user) return;
      const body = await readBody(req);
      const title = String(body.title || '').trim();
      if (!title) return sendJson(res, 400, { error: 'লিংকের টাইটেল দিন' });

      let slug = sanitizeSlug(body.slug || title);
      if (!slug) slug = `pay-${crypto.randomBytes(3).toString('hex')}`;
      const existing = db.prepare('SELECT id FROM payment_links WHERE slug = ?').get(slug);
      if (existing) slug = `${slug}-${crypto.randomBytes(2).toString('hex')}`;

      const amount = Math.max(0, Number(body.amount || 0));
      const allowCustom = body.allow_custom_amount ? 1 : 0;
      if (!allowCustom && amount <= 0) {
        return sendJson(res, 400, { error: 'নির্দিষ্ট টাকার পরিমাণ দিন অথবা Custom Amount চালু করুন' });
      }

      const ins = db
        .prepare(
          `INSERT INTO payment_links (slug, user_id, title, description, amount, allow_custom_amount, redirect_url, active)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
        )
        .run(
          slug,
          user.id,
          title.slice(0, 120),
          String(body.description || '').trim().slice(0, 400),
          amount,
          allowCustom,
          String(body.redirect_url || '').trim().slice(0, 400)
        );
      const link = db.prepare('SELECT * FROM payment_links WHERE id = ?').get(Number(ins.lastInsertRowid));
      return sendJson(res, 201, { ok: true, link, url: `${origin}/p/${link.slug}` });
    }

    const linkDelMatch = pathname.match(/^\/api\/dashboard\/links\/(\d+)$/);
    if (method === 'DELETE' && linkDelMatch) {
      const user = requireSession(req, res);
      if (!user) return;
      const id = Number(linkDelMatch[1]);
      const link = db.prepare('SELECT * FROM payment_links WHERE id = ?').get(id);
      if (!link) return sendJson(res, 404, { error: 'Link not found' });
      if (user.role !== 'admin' && link.user_id !== user.id) return sendJson(res, 403, { error: 'Forbidden' });
      db.prepare('DELETE FROM payment_links WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true });
    }

    // API Keys & Webhook Logs
    if (method === 'GET' && pathname === '/api/dashboard/keys') {
      const user = requireSession(req, res);
      if (!user) return;
      const keys =
        user.role === 'admin'
          ? db
              .prepare(
                `SELECT k.*, u.name AS owner_name, u.email AS owner_email
                 FROM api_keys k JOIN users u ON u.id = k.user_id
                 ORDER BY k.id DESC`
              )
              .all()
          : db.prepare('SELECT * FROM api_keys WHERE user_id = ? ORDER BY id DESC').all(user.id);
      return sendJson(res, 200, {
        keys,
        endpoints: {
          checkout_v2: `${origin}/api/checkout-v2`,
          verify_payment: `${origin}/api/verify-payment`,
        },
      });
    }

    if (method === 'POST' && pathname === '/api/dashboard/keys') {
      const user = requireSession(req, res);
      if (!user) return;
      if (user.role !== 'admin') {
        const maxKeys = Number(user.subscription?.max_api_keys || 0);
        if (maxKeys > 0) {
          const curCount = db.prepare('SELECT COUNT(*) AS cnt FROM api_keys WHERE user_id = ?').get(user.id).cnt;
          if (curCount >= maxKeys) {
            return sendJson(res, 403, {
              error: `আপনার বর্তমান প্ল্যানে সর্বোচ্চ ${maxKeys}টি API Key তৈরি করা যাবে। আনলিমিটেড API Key পেতে প্ল্যান আপগ্রেড করুন।`,
            });
          }
        }
      }
      const body = await readBody(req);
      const label = String(body.label || 'Store API Key').trim().slice(0, 80);
      const newKey = generateApiKey('np_live');
      const ins = db
        .prepare(
          `INSERT INTO api_keys (user_id, label, api_key, default_webhook_url, default_redirect_url, allowed_domain)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          user.id,
          label,
          newKey,
          String(body.default_webhook_url || '').trim(),
          String(body.default_redirect_url || '').trim(),
          String(body.allowed_domain || '').trim()
        );
      return sendJson(res, 201, {
        ok: true,
        key: db.prepare('SELECT * FROM api_keys WHERE id = ?').get(Number(ins.lastInsertRowid)),
      });
    }

    const keyToggleMatch = pathname.match(/^\/api\/dashboard\/keys\/(\d+)\/toggle$/);
    if (method === 'POST' && keyToggleMatch) {
      const user = requireSession(req, res);
      if (!user) return;
      const id = Number(keyToggleMatch[1]);
      const row = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(id);
      if (!row) return sendJson(res, 404, { error: 'Key not found' });
      if (user.role !== 'admin' && row.user_id !== user.id) return sendJson(res, 403, { error: 'Forbidden' });
      const nextStatus = row.status === 'active' ? 'disabled' : 'active';
      db.prepare('UPDATE api_keys SET status = ? WHERE id = ?').run(nextStatus, id);
      return sendJson(res, 200, { ok: true, status: nextStatus });
    }

    const keyDelMatch = pathname.match(/^\/api\/dashboard\/keys\/(\d+)$/);
    if (method === 'DELETE' && keyDelMatch) {
      const user = requireSession(req, res);
      if (!user) return;
      const id = Number(keyDelMatch[1]);
      const row = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(id);
      if (!row) return sendJson(res, 404, { error: 'Key not found' });
      if (user.role !== 'admin' && row.user_id !== user.id) return sendJson(res, 403, { error: 'Forbidden' });
      db.prepare('DELETE FROM api_keys WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'GET' && pathname === '/api/dashboard/webhooks') {
      const user = requireSession(req, res);
      if (!user) return;
      const logs =
        user.role === 'admin'
          ? db.prepare('SELECT * FROM webhook_logs ORDER BY id DESC LIMIT 80').all()
          : db
              .prepare(
                `SELECT w.* FROM webhook_logs w
                 JOIN invoices i ON i.invoice_id = w.invoice_id
                 WHERE i.user_id = ?
                 ORDER BY w.id DESC LIMIT 80`
              )
              .all(user.id);
      return sendJson(res, 200, { webhooks: logs });
    }

    // Premium Subscription Plans & Billing
    if (method === 'GET' && pathname === '/api/dashboard/billing') {
      const user = requireSession(req, res);
      if (!user) return;
      const isAdmin = user.role === 'admin';
      const plans = getPlans({ onlyActive: !isAdmin });

      const history = isAdmin
        ? db
            .prepare(
              `SELECT s.*, u.name AS user_name, u.email AS user_email
               FROM subscriptions s
               JOIN users u ON u.id = s.user_id
               ORDER BY s.id DESC LIMIT 80`
            )
            .all()
        : db
            .prepare('SELECT * FROM subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 40')
            .all(user.id);

      const merchants = isAdmin
        ? db
            .prepare("SELECT id, name, email, role, status, plan_code, plan_name, plan_expires_at, subscription_status, created_at FROM users WHERE role != 'admin' ORDER BY id DESC")
            .all()
            .map((m) => ({ ...m, subscription: getUserPlanInfo(m) }))
        : [];

      return sendJson(res, 200, {
        user,
        subscription: user.subscription,
        plans,
        history,
        merchants,
      });
    }

    if (method === 'POST' && pathname === '/api/dashboard/subscription/checkout') {
      const user = requireSession(req, res);
      if (!user) return;
      const body = await readBody(req);
      const planCode = String(body.plan_code || '').trim().toLowerCase();
      const plan = db
        .prepare('SELECT * FROM subscription_plans WHERE code = ? AND active = 1')
        .get(planCode);
      if (!plan) {
        return sendJson(res, 404, { error: 'নির্বাচিত প্রিমিয়াম প্ল্যানটি পাওয়া যায়নি' });
      }

      if (plan.code === 'free_trial' || Number(plan.price) <= 0) {
        const alreadyUsed = db
          .prepare("SELECT id FROM subscriptions WHERE user_id = ? AND plan_code = 'free_trial' LIMIT 1")
          .get(user.id);
        if (alreadyUsed) {
          return sendJson(res, 400, { error: 'ফ্রি ট্রায়াল একবারই নেওয়া যায়! অনুগ্রহ করে প্রিমিয়াম প্যাকেজ বেছে নিন।' });
        }
        activateUserSubscription({
          userId: user.id,
          planCode: 'free_trial',
          planName: plan.bn_name || 'ফ্রি ট্রায়াল',
          durationDays: Number(plan.duration_days || 1),
          amount: 0,
          invoiceId: 'FREE-TRIAL',
        });
        return sendJson(res, 200, {
          ok: true,
          trial_activated: true,
          message: 'ফ্রি ট্রায়াল সফলভাবে চালু হয়েছে!',
          payment_url: `${origin}/admin?tab=billing&subscribed=1`,
        });
      }

      const adminOwner = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
      const ownerId = adminOwner ? adminOwner.id : user.id;

      const created = createInvoiceRecord({
        userId: ownerId,
        fullName: user.name,
        email: user.email,
        amount: Number(plan.price),
        metadata: {
          type: 'plan_subscription',
          subscriber_user_id: user.id,
          plan_code: plan.code,
          plan_name: plan.bn_name,
          duration_days: Number(plan.duration_days),
          product: `${plan.bn_name} (${plan.duration_days} দিন)`,
        },
        redirectUrl: `${origin}/admin?tab=billing&subscribed=1`,
        cancelUrl: `${origin}/admin?tab=billing`,
        webhookUrl: '',
        origin,
      });

      return sendJson(res, 200, {
        ok: true,
        invoice_id: created.invoice.invoice_id,
        payment_url: created.payment_url,
      });
    }

    const planPutMatch = pathname.match(/^\/api\/dashboard\/plans\/([a-z0-9_-]+)$/);
    if (method === 'PUT' && planPutMatch) {
      const user = requireAdmin(req, res);
      if (!user) return;
      const code = planPutMatch[1].toLowerCase();
      const existing = db.prepare('SELECT * FROM subscription_plans WHERE code = ?').get(code);
      if (!existing) return sendJson(res, 404, { error: 'প্ল্যান পাওয়া যায়নি' });

      const body = await readBody(req);
      const price = Math.max(0, Number(body.price ?? existing.price));
      const originalPrice = Math.max(0, Number(body.original_price ?? existing.original_price ?? 0));
      const durationDays = Math.max(1, Math.round(Number(body.duration_days ?? existing.duration_days)));
      const maxApiKeys = Math.max(0, Math.round(Number(body.max_api_keys ?? existing.max_api_keys)));
      const maxDevices = Math.max(1, Math.round(Number(body.max_devices ?? existing.max_devices ?? 1)));
      const featuresArr = Array.isArray(body.features)
        ? body.features.map((f) => String(f || '').trim()).filter(Boolean)
        : String(body.features_text || '')
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean);

      db.prepare(`
        UPDATE subscription_plans
        SET name = ?,
            bn_name = ?,
            subtitle = ?,
            duration_days = ?,
            price = ?,
            original_price = ?,
            badge = ?,
            is_popular = ?,
            max_api_keys = ?,
            max_devices = ?,
            features_json = ?,
            active = ?
        WHERE code = ?
      `).run(
        String(body.name ?? existing.name).trim(),
        String(body.bn_name ?? existing.bn_name).trim(),
        String(body.subtitle ?? existing.subtitle ?? '').trim(),
        durationDays,
        price,
        originalPrice,
        String(body.badge ?? existing.badge).trim(),
        body.is_popular === undefined ? existing.is_popular : body.is_popular ? 1 : 0,
        maxApiKeys,
        maxDevices,
        featuresArr.length > 0 ? JSON.stringify(featuresArr) : existing.features_json,
        body.active === undefined ? existing.active : body.active ? 1 : 0,
        code
      );

      return sendJson(res, 200, { ok: true, plans: getPlans() });
    }

    const merchantPlanMatch = pathname.match(/^\/api\/dashboard\/merchants\/(\d+)\/plan$/);
    if (method === 'POST' && merchantPlanMatch) {
      const user = requireAdmin(req, res);
      if (!user) return;
      const targetUserId = Number(merchantPlanMatch[1]);
      const body = await readBody(req);
      const planCode = String(body.plan_code || '').trim().toLowerCase();

      if (planCode === 'revoke') {
        revokeUserSubscription(targetUserId);
        return sendJson(res, 200, { ok: true, message: 'মার্চেন্টের প্রিমিয়াম প্ল্যান বাতিল করা হয়েছে' });
      }

      const plan = db.prepare('SELECT * FROM subscription_plans WHERE code = ?').get(planCode);
      if (!plan) return sendJson(res, 404, { error: 'বৈধ প্ল্যান নির্বাচন করুন' });

      const updatedUser = activateUserSubscription({
        userId: targetUserId,
        planCode: plan.code,
        planName: plan.bn_name,
        durationDays: Number(plan.duration_days),
        amount: Number(body.amount ?? 0),
        invoiceId: 'ADMIN-GRANT',
      });

      return sendJson(res, 200, {
        ok: true,
        message: `${plan.bn_name} সফলভাবে অ্যাক্টিভেট হয়েছে`,
        user: sanitizeUser(updatedUser),
      });
    }

    // Settings (Admin)
    if (method === 'GET' && pathname === '/api/dashboard/settings') {
      const user = requireAdmin(req, res);
      if (!user) return;
      return sendJson(res, 200, { settings: getSettings() });
    }

    if (method === 'PUT' && pathname === '/api/dashboard/settings') {
      const user = requireAdmin(req, res);
      if (!user) return;
      const body = await readBody(req);
      const allowedKeys = [
        'brand_name',
        'brand_tagline',
        'accent_color',
        'support_whatsapp',
        'support_telegram',
        'support_email',
        'verification_mode',
        'invoice_expiry_minutes',
        'amount_tolerance',
        'allow_registration',
        'require_active_plan',
      ];
      for (const k of allowedKeys) {
        if (body[k] !== undefined) {
          setSetting(k, body[k]);
        }
      }
      return sendJson(res, 200, { ok: true, settings: getSettings() });
    }

    if (method === 'POST' && pathname === '/api/dashboard/settings/rotate-sms-token') {
      const user = requireAdmin(req, res);
      if (!user) return;
      const nextToken = generateSmsToken();
      setSetting('sms_webhook_token', nextToken);
      return sendJson(res, 200, {
        ok: true,
        sms_webhook_token: nextToken,
        webhook_url_with_token: `${origin}/api/sms/webhook?token=${nextToken}`,
      });
    }

    // =========================================================================
    // 8. STATIC PAGES, PLANS, DEMO REDIRECT & ASSETS
    // =========================================================================
    if (method === 'GET') {
      if (pathname === '/favicon.ico') {
        return serveFile(res, path.join(PUBLIC_DIR, 'favicon.svg'));
      }
      if (pathname === '/' || pathname === '/index.html') {
        return serveFile(res, path.join(PUBLIC_DIR, 'index.html'));
      }
      if (pathname === '/plans' || pathname === '/plans.php' || pathname === '/plans.html') {
        return serveFile(res, path.join(PUBLIC_DIR, 'plans.html'));
      }
      if (pathname === '/pay/demo' || pathname === '/pay/demo.php') {
        const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
        if (admin) {
          const created = createInvoiceRecord({
            userId: admin.id,
            fullName: 'Demo Customer',
            email: 'demo@niloypay.shop',
            amount: 500,
            metadata: { is_demo: true, product: 'NiloyPay Demo Payment' },
            redirectUrl: `${origin}/?demo_paid=1`,
            cancelUrl: `${origin}/`,
            webhookUrl: '',
            origin,
          });
          res.writeHead(302, { Location: `/pay/${created.invoice.invoice_id}` });
          res.end();
          return;
        }
      }
      if (pathname.startsWith('/pay/')) {
        return serveFile(res, path.join(PUBLIC_DIR, 'checkout.html'));
      }
      if (pathname.startsWith('/p/')) {
        return serveFile(res, path.join(PUBLIC_DIR, 'paylink.html'));
      }
      if (pathname === '/admin/register.php' || pathname === '/register') {
        res.writeHead(302, { Location: '/admin?mode=register' });
        res.end();
        return;
      }
      if (pathname === '/admin/docs.php') {
        res.writeHead(302, { Location: '/admin?tab=api' });
        res.end();
        return;
      }
      if (pathname === '/admin/links.php') {
        res.writeHead(302, { Location: '/admin?tab=links' });
        res.end();
        return;
      }
      if (pathname === '/admin' || pathname === '/admin/login.php' || pathname === '/dashboard' || pathname === '/login') {
        return serveFile(res, path.join(PUBLIC_DIR, 'admin.html'));
      }

      // Safe static asset resolution inside PUBLIC_DIR
      const safeRel = path.normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, '');
      const fullPath = path.join(PUBLIC_DIR, safeRel);
      if (fullPath.startsWith(PUBLIC_DIR) && fs.existsSync(fullPath) && !fs.statSync(fullPath).isDirectory()) {
        return serveFile(res, fullPath);
      }
    }

    return sendJson(res, 404, { error: 'Route not found' });
  } catch (err) {
    console.error('[NiloyPay Error]', err);
    return sendJson(res, 500, {
      error: err && err.message ? err.message : 'Internal Server Error',
    });
  }
}

const server = http.createServer(handleRequest);
server.listen(PORT, '0.0.0.0', () => {
  console.log(`NiloyPay Gateway running on http://0.0.0.0:${PORT}`);
});
