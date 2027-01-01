'use strict';

const crypto = require('node:crypto');
const { db } = require('./db');

function formatInvoicePayload(invoice) {
  let metadata = {};
  try {
    metadata = JSON.parse(invoice.metadata_json || '{}');
  } catch {
    metadata = {};
  }

  return {
    full_name: invoice.full_name || 'Customer',
    email: invoice.email || '',
    amount: Number(invoice.amount || 0).toFixed(2),
    fee: Number(invoice.fee || 0).toFixed(2),
    charged_amount: Number(invoice.charged_amount || invoice.amount || 0).toFixed(2),
    invoice_id: invoice.invoice_id,
    metadata,
    payment_method: invoice.payment_method || '',
    sender_number: invoice.sender_number || '',
    transaction_id: invoice.transaction_id || '',
    date: invoice.paid_at || invoice.updated_at || invoice.created_at,
    status: invoice.status,
  };
}

async function sendWebhookAttempt(invoice, attempt = 1) {
  const url = String(invoice.webhook_url || '').trim();
  if (!url || !/^https?:\/\//i.test(url)) {
    return { skipped: true, reason: 'No valid webhook URL configured' };
  }

  let apiKeyValue = '';
  if (invoice.api_key_id) {
    const keyRow = db
      .prepare('SELECT api_key FROM api_keys WHERE id = ?')
      .get(invoice.api_key_id);
    if (keyRow) apiKeyValue = keyRow.api_key;
  }

  const payload = formatInvoicePayload(invoice);
  const bodyStr = JSON.stringify(payload);
  const signature = apiKeyValue
    ? crypto.createHmac('sha256', apiKeyValue).update(bodyStr).digest('hex')
    : '';

  let statusCode = 0;
  let responseBody = '';
  let success = 0;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);

    const headers = {
      'Content-Type': 'application/json',
      'User-Agent': 'NiloyPay-Webhook/1.0',
    };
    if (apiKeyValue) {
      headers['RT-UDDOKTAPAY-API-KEY'] = apiKeyValue;
      headers['X-GATEWAY-KEY'] = apiKeyValue;
      headers['X-NILOYPAY-SIGNATURE'] = signature;
    }

    const resp = await fetch(url, {
      method: 'POST',
      headers,
      body: bodyStr,
      signal: controller.signal,
    });
    clearTimeout(timer);

    statusCode = resp.status;
    responseBody = (await resp.text()).slice(0, 600);
    success = resp.ok ? 1 : 0;
  } catch (err) {
    statusCode = 0;
    responseBody = String(err && err.message ? err.message : 'Network error').slice(0, 600);
    success = 0;
  }

  db.prepare(`
    INSERT INTO webhook_logs (invoice_id, url, status_code, response_body, attempt, success, payload_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(invoice.invoice_id, url, statusCode, responseBody, attempt, success, bodyStr);

  return { success: Boolean(success), statusCode, responseBody, attempt };
}

function dispatchWebhookAsync(invoiceId) {
  const invoice = db.prepare('SELECT * FROM invoices WHERE invoice_id = ?').get(invoiceId);
  if (!invoice || !invoice.webhook_url) return;

  setImmediate(async () => {
    const first = await sendWebhookAttempt(invoice, 1);
    if (!first.skipped && !first.success) {
      setTimeout(async () => {
        const fresh = db.prepare('SELECT * FROM invoices WHERE invoice_id = ?').get(invoiceId);
        if (fresh) {
          await sendWebhookAttempt(fresh, 2);
        }
      }, 3500);
    }
  });
}

module.exports = {
  formatInvoicePayload,
  sendWebhookAttempt,
  dispatchWebhookAsync,
};
