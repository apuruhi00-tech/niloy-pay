'use strict';

/**
 * Bangladeshi MFS SMS Parser
 * Supports real SMS formats forwarded from Android apps (SMS Forwarder, MacroDroid, Tasker, Traccar/HTTP SMS)
 * for bKash, Nagad, Rocket (16216 / DBBL), and Upay.
 */

function normalizeBdPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.startsWith('880') && digits.length >= 13) {
    return digits.slice(2, 13);
  }
  // Rocket account numbers can have 12 digits (11-digit BD mobile + 1 check digit)
  if (digits.length === 12 && /^01[3-9]\d{9}$/.test(digits)) {
    return digits.slice(0, 11);
  }
  return digits;
}

function isValidBdPhone(phone) {
  return /^01[3-9]\d{8}$/.test(normalizeBdPhone(phone));
}

function isValidTrxId(trxId) {
  const clean = String(trxId || '').trim().toUpperCase();
  return /^[A-Z0-9]{6,24}$/.test(clean);
}

function detectProvider(senderAddress, message) {
  const s = String(senderAddress || '').toLowerCase();
  const m = String(message || '').toLowerCase();

  if (s.includes('bkash') || m.includes('bkash')) return 'bkash';
  if (s.includes('nagad') || m.includes('nagad')) return 'nagad';
  if (s.includes('16216') || s.includes('rocket') || s.includes('dbbl') || m.includes('rocket') || m.includes('a/c:')) {
    return 'rocket';
  }
  if (s.includes('upay') || m.includes('upay')) return 'upay';

  // Fallback heuristics from SMS phrasing
  if (/\bmoney received\.\s*amount:/i.test(message) || /\btxnid:/i.test(message)) return 'nagad';
  if (/\btrxid\s+[a-z0-9]{8,12}\b/i.test(message)) return 'bkash';
  if (/\btxnid\s*:\s*\d{8,14}\b/i.test(message)) return 'rocket';

  return 'unknown';
}

function isOutgoingSms(message) {
  const m = String(message || '').toLowerCase();
  const outgoingPatterns = [
    /you have sent\b/i,
    /send money tk[\s.]*[\d,.]+\s+to\b/i,
    /cash out tk[\s.]*[\d,.]+\s+to\b/i,
    /payment of tk[\s.]*[\d,.]+\s+to\b/i,
    /mobile recharge\b/i,
    /successfully paid tk\b/i,
    /send money successful\b/i,
  ];
  return outgoingPatterns.some((re) => re.test(m));
}

function isIncomingPaymentSms(message) {
  const m = String(message || '').toLowerCase();
  if (isOutgoingSms(m)) return false;
  const incomingPatterns = [
    /received/i,
    /cash out\s+tk[\s.]*[\d,.]+\s+from/i,
    /cash out received/i,
    /money received/i,
    /payment received/i,
    /b2p/i,
  ];
  return incomingPatterns.some((re) => re.test(m));
}

function parseAmount(message) {
  // Prioritize amount right after "received", "Amount:", "Cash Out", or "Payment" before "Fee"/"Balance"
  const primaryPatterns = [
    /(?:received(?:\s+payment)?|amount\s*:|cash\s*out(?:\s+received)?|payment(?:\s+of)?)\s*(?:tk\.?|bdt|৳)?\s*([\d,]+(?:\.\d{1,2})?)/i,
    /(?:tk\.?|bdt|৳)\s*([\d,]+(?:\.\d{1,2})?)\s*(?:received|from)/i,
    /(?:tk\.?|bdt|৳)\s*([\d,]+(?:\.\d{1,2})?)/i,
  ];

  for (const re of primaryPatterns) {
    const match = String(message || '').match(re);
    if (match && match[1]) {
      const num = parseFloat(match[1].replace(/,/g, ''));
      if (Number.isFinite(num) && num > 0) {
        return Math.round(num * 100) / 100;
      }
    }
  }
  return null;
}

function parseTrxId(message) {
  const patterns = [
    /(?:trx\s*id|txn\s*id|trxn\s*id|transaction\s*id)\s*[:#\-]?\s*([A-Z0-9]{6,24})/i,
    /\bref(?:erence)?\s*[:#\-]?\s*([A-Z0-9]{8,20})\b/i,
  ];

  // Prefer explicit TrxID / TxnID match first
  const primary = String(message || '').match(patterns[0]);
  if (primary && primary[1]) {
    const clean = primary[1].trim().toUpperCase();
    if (isValidTrxId(clean)) return clean;
  }
  return '';
}

function parseSenderPhone(message) {
  const patterns = [
    /(?:from\s+(?:a\/c\s*[:\-]?\s*)?|sender\s*[:\-]?\s*|customer\s*[:\-]?\s*)(\+?8801[3-9]\d{8,9}|01[3-9]\d{8,9})/i,
    /\b(\+?8801[3-9]\d{8,9}|01[3-9]\d{8,9})\b/,
  ];

  for (const re of patterns) {
    const match = String(message || '').match(re);
    if (match && match[1]) {
      const norm = normalizeBdPhone(match[1]);
      if (isValidBdPhone(norm)) return norm;
    }
  }
  return '';
}

function parseIncomingSms({ sender = '', message = '', providerHint = '' }) {
  const rawMessage = String(message || '').trim();
  const senderAddress = String(sender || '').trim();

  const detected =
    providerHint && ['bkash', 'nagad', 'rocket', 'upay'].includes(String(providerHint).toLowerCase())
      ? String(providerHint).toLowerCase()
      : detectProvider(senderAddress, rawMessage);

  const incoming = isIncomingPaymentSms(rawMessage);
  const trxId = parseTrxId(rawMessage);
  const amount = parseAmount(rawMessage);
  const senderNumber = parseSenderPhone(rawMessage);

  return {
    provider: detected,
    senderAddress,
    rawMessage,
    isIncomingPayment: incoming,
    trxId,
    amount,
    senderNumber,
    parseable: Boolean(incoming && trxId && amount && amount > 0),
  };
}

module.exports = {
  normalizeBdPhone,
  isValidBdPhone,
  isValidTrxId,
  detectProvider,
  parseIncomingSms,
};
