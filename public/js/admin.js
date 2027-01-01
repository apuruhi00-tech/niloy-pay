'use strict';

const appState = {
  user: null,
  activeTab: 'overview',
  txStatusFilter: 'ALL',
  txSearch: '',
  smsGuideApp: 'niloypay_apk',
  billingGroup: 'monthly',
  adminPlanGroup: 'monthly',
  overview: null,
  keysData: null,
};

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtBdt(n) {
  return '৳' + Number(n || 0).toLocaleString('en-BD', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function toast(msg, type = '') {
  const stack = document.getElementById('toastStack');
  const el = document.createElement('div');
  el.className = `toast ${type ? 'toast-' + type : ''}`;
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

async function copyText(text, label = 'কপি') {
  try {
    await navigator.clipboard.writeText(String(text));
    toast(`${label} ক্লিপবোর্ডে কপি হয়েছে`, 'success');
  } catch {
    toast('কপি করা যায়নি', 'error');
  }
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || data.message || `HTTP ${res.status}`);
  }
  return data;
}

function statusBadge(status) {
  const s = String(status || '').toUpperCase();
  if (s === 'COMPLETED' || s === 'MATCHED' || s === 'ACTIVE') return `<span class="badge badge-success">${esc(s)}</span>`;
  if (s === 'SUBMITTED' || s === 'UNMATCHED') return `<span class="badge badge-warning">${esc(s)}</span>`;
  if (s === 'PENDING') return `<span class="badge badge-info">${esc(s)}</span>`;
  if (s === 'CANCELLED' || s === 'EXPIRED' || s === 'REFUNDED' || s === 'DUPLICATE') {
    return `<span class="badge badge-danger">${esc(s)}</span>`;
  }
  return `<span class="badge badge-neutral">${esc(s)}</span>`;
}

function mfsBadge(code) {
  const c = String(code || '').toLowerCase();
  if (!c) return '<span class="badge badge-neutral">—</span>';
  const cls = ['bkash', 'nagad', 'rocket', 'upay', 'binance'].includes(c) ? `mfs-${c}` : 'mfs-unknown';
  return `<span class="mfs-pill ${cls}">${esc(c)}</span>`;
}

// =========================================================================
// AUTH FLOW
// =========================================================================
document.querySelectorAll('.auth-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.auth-tab').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const mode = btn.dataset.mode;
    document.getElementById('loginForm').style.display = mode === 'login' ? 'block' : 'none';
    document.getElementById('registerForm').style.display = mode === 'register' ? 'block' : 'none';
    document.getElementById('authErr').style.display = 'none';
  });
});

document.getElementById('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('authErr');
  errEl.style.display = 'none';
  const btn = document.getElementById('loginBtn');
  btn.disabled = true;
  try {
    const data = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: document.getElementById('loginEmail').value.trim(),
        password: document.getElementById('loginPass').value,
      }),
    });
    appState.user = data.user;
    enterDashboard();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.style.display = 'block';
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('registerForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('authErr');
  errEl.style.display = 'none';
  const btn = document.getElementById('regBtn');
  btn.disabled = true;
  try {
    const data = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('regName').value.trim(),
        email: document.getElementById('regEmail').value.trim(),
        password: document.getElementById('regPass').value,
      }),
    });
    appState.user = data.user;
    toast('মার্চেন্ট অ্যাকাউন্ট তৈরি হয়েছে!', 'success');
    enterDashboard();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.style.display = 'block';
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('logoutBtn').addEventListener('click', async () => {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  appState.user = null;
  document.getElementById('appShell').classList.remove('active');
  document.getElementById('authView').style.display = 'flex';
});

// =========================================================================
// NAVIGATION & MODAL
// =========================================================================
const TAB_TITLES = {
  overview: 'ওভারভিউ',
  transactions: 'ট্রানজেকশন ও ইনভয়েস',
  sms: 'Android SMS অটো-ভেরিফাই হাব',
  methods: 'পেমেন্ট মেথড (bKash / Nagad / Rocket / Upay)',
  links: 'হোস্টেড পেমেন্ট লিংক',
  api: 'API Keys ও Webhook লগ',
  billing: 'প্রিমিয়াম প্ল্যান ও বিলিং',
  settings: 'গেটওয়ে সেটিংস',
};

document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab;
    switchTab(tab);
    document.getElementById('sidebar').classList.remove('open');
  });
});

document.getElementById('mobileMenuBtn').addEventListener('click', () => {
  document.getElementById('sidebar').classList.toggle('open');
});

const newInvModal = document.getElementById('newInvoiceModal');
document.getElementById('openNewInvModal').addEventListener('click', () => newInvModal.classList.add('open'));
document.getElementById('closeNewInvModal').addEventListener('click', () => newInvModal.classList.remove('open'));
newInvModal.addEventListener('click', (e) => {
  if (e.target === newInvModal) newInvModal.classList.remove('open');
});

document.getElementById('createInvoiceForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('createInvSubmitBtn');
  btn.disabled = true;
  try {
    const res = await api('/api/dashboard/invoices/create', {
      method: 'POST',
      body: JSON.stringify({
        full_name: document.getElementById('niName').value.trim(),
        email: document.getElementById('niEmail').value.trim(),
        amount: Number(document.getElementById('niAmount').value),
        note: document.getElementById('niNote').value.trim(),
        redirect_url: document.getElementById('niRedirect').value.trim(),
      }),
    });
    newInvModal.classList.remove('open');
    e.target.reset();
    await copyText(res.payment_url, 'চেকআউট লিংক');
    toast(`ইনভয়েস ${res.invoice.invoice_id} তৈরি হয়েছে`, 'success');
    switchTab('transactions');
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
});

function enterDashboard() {
  document.getElementById('authView').style.display = 'none';
  document.getElementById('appShell').classList.add('active');
  document.getElementById('sidebarUserName').textContent = `${appState.user.name} (${appState.user.role})`;
  document.getElementById('sidebarUserEmail').textContent = appState.user.email;

  const isAdmin = appState.user.role === 'admin';
  document.querySelectorAll('.admin-only').forEach((el) => {
    el.style.display = isAdmin ? 'flex' : 'none';
  });

  const urlParams = new URLSearchParams(window.location.search);
  const reqTab = urlParams.get('tab');
  if (urlParams.get('subscribed') === '1') {
    toast('✓ আপনার প্রিমিয়াম সাবস্ক্রিপশন পেমেন্ট সম্পন্ন হয়েছে!', 'success');
  }
  const allowedTabs = ['overview', 'transactions', 'sms', 'methods', 'links', 'api', 'billing', 'settings'];
  const startTab = reqTab && allowedTabs.includes(reqTab) ? reqTab : 'overview';
  switchTab(startTab);
}

function switchTab(tab) {
  appState.activeTab = tab;
  document.querySelectorAll('.nav-item').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  document.getElementById('pageTitle').textContent = TAB_TITLES[tab] || 'ড্যাশবোর্ড';

  if (tab === 'overview') return renderOverview();
  if (tab === 'transactions') return renderTransactions();
  if (tab === 'sms') return renderSmsHub();
  if (tab === 'methods') return renderMethods();
  if (tab === 'links') return renderLinks();
  if (tab === 'api') return renderApiKeys();
  if (tab === 'billing') return renderBilling();
  if (tab === 'settings') return renderSettings();
}

// =========================================================================
// TAB 1: OVERVIEW
// =========================================================================
async function renderOverview() {
  const root = document.getElementById('pageContent');
  root.innerHTML = `<div class="empty-state"><span class="spinner"></span> ডাটা লোড হচ্ছে...</div>`;

  try {
    const data = await api('/api/dashboard/overview');
    appState.overview = data;
    const s = data.stats;
    const autoRate = s.completed_count > 0 ? Math.round((s.sms_auto_count / s.completed_count) * 100) : 0;

    // Build 7-day chart bars
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400 * 1000);
      const iso = d.toISOString().slice(0, 10);
      const found = (data.chart || []).find((r) => r.day === iso);
      days.push({
        label: iso.slice(5),
        volume: found ? Number(found.volume || 0) : 0,
      });
    }
    const maxVol = Math.max(100, ...days.map((d) => d.volume));

    const chartHtml = days
      .map((d) => {
        const h = Math.max(6, Math.round((d.volume / maxVol) * 125));
        return `
          <div class="bar-col">
            <span class="bar-amt">${d.volume > 0 ? '৳' + Math.round(d.volume) : ''}</span>
            <div class="bar-fill" style="height: ${h}px;" title="${d.label}: ${fmtBdt(d.volume)}"></div>
            <span class="bar-lbl">${d.label}</span>
          </div>
        `;
      })
      .join('');

    const methodsHtml =
      (data.method_stats || []).length === 0
        ? `<div class="empty-state">এখনো কোনো সফল ট্রানজেকশন নেই</div>`
        : data.method_stats
            .map(
              (m) => `
                <div style="display: flex; align-items: center; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid var(--border);">
                  <div style="display: flex; align-items: center; gap: 10px;">
                    ${mfsBadge(m.method)}
                    <span style="font-size: 13px; color: var(--ink-muted);">${m.count}টি পেমেন্ট</span>
                  </div>
                  <strong class="mono">${fmtBdt(m.volume)}</strong>
                </div>
              `
            )
            .join('');

    const recentHtml =
      (data.recent_invoices || []).length === 0
        ? `<tr><td colspan="6" class="empty-state">কোনো ইনভয়েস পাওয়া যায়নি। "+ নতুন ইনভয়েস" বা API দিয়ে প্রথম পেমেন্ট তৈরি করুন।</td></tr>`
        : data.recent_invoices
            .map(
              (inv) => `
                <tr>
                  <td><a href="/pay/${esc(inv.invoice_id)}" target="_blank" class="mono" style="color: var(--accent); font-weight: 600;">${esc(inv.invoice_id)}</a></td>
                  <td>
                    <div style="font-weight: 600;">${esc(inv.full_name)}</div>
                    <div style="font-size: 12px; color: var(--ink-muted);">${esc(inv.email || '—')}</div>
                  </td>
                  <td>${mfsBadge(inv.payment_method)}</td>
                  <td class="mono">${esc(inv.transaction_id || '—')}</td>
                  <td class="mono" style="font-weight: 700;">${fmtBdt(inv.charged_amount)}</td>
                  <td>${statusBadge(inv.status)}</td>
                </tr>
              `
            )
            .join('');

    const sub = data.user?.subscription || {};
    const merchantPlanBanner =
      data.user?.role !== 'admin'
        ? sub.active
          ? `<div class="card card-pad" style="margin-bottom: 18px; background: var(--accent-soft); border-color: var(--accent-border); display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;">
               <div><strong style="color: #065F46;">${esc(sub.plan_name)}</strong> <span style="font-size: 13px; color: #047857;">— বাকি আছে ${sub.days_remaining} দিন (মেয়াদ: ${esc(String(sub.expires_at || '').slice(0, 10))})</span></div>
               <button type="button" class="btn btn-outline btn-sm" onclick="switchTab('billing')">প্ল্যান রিনিউ / আপগ্রেড</button>
             </div>`
          : `<div class="card card-pad" style="margin-bottom: 18px; background: var(--warning-soft); border-color: #FDE68A; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;">
               <div><strong style="color: #92400E;">আপনার প্রিমিয়াম প্ল্যান সক্রিয় নেই</strong> <span style="font-size: 13px; color: #92400E;">— লাইভ API চালু করতে ১ মাস, ৬ মাস বা ১ বছরের প্রিমিয়াম প্ল্যান নিন।</span></div>
               <button type="button" class="btn btn-primary btn-sm" onclick="switchTab('billing')">প্রিমিয়াম প্ল্যান নিন →</button>
             </div>`
        : '';

    root.innerHTML = `
      ${merchantPlanBanner}
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">আজকের আয় (Today)</div>
          <div class="kpi-val">${fmtBdt(s.today_volume)}</div>
          <div class="kpi-sub">সম্পন্ন পেমেন্ট থেকে</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">মোট সেটেলড ভলিউম</div>
          <div class="kpi-val" style="color: var(--accent);">${fmtBdt(s.total_volume)}</div>
          <div class="kpi-sub">মোট ${s.completed_count}টি সফল ইনভয়েস</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">SMS অটো-ভেরিফিকেশন</div>
          <div class="kpi-val">${autoRate}%</div>
          <div class="kpi-sub">${s.sms_auto_count}টি অটো ম্যাচ হয়েছে</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">রিভিউ অপেক্ষমান</div>
          <div class="kpi-val" style="color: ${s.pending_review_count > 0 ? 'var(--warning)' : 'var(--ink-primary)'};">${s.pending_review_count}</div>
          <div class="kpi-sub">মোট ${s.total_invoices}টি ইনভয়েস</div>
        </div>
      </div>

      <div class="split-grid">
        <div class="card">
          <div class="card-header">
            <h2>গত ৭ দিনের পেমেন্ট ভলিউম</h2>
            <span class="badge badge-neutral">BDT ৳</span>
          </div>
          <div class="card-body">
            <div class="bar-chart">${chartHtml}</div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2>মেথড অনুযায়ী পেমেন্ট</h2>
            ${data.sms_summary ? `<span class="badge badge-info">SMS: ${data.sms_summary.total_sms || 0}</span>` : ''}
          </div>
          <div class="card-body">${methodsHtml}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2>সাম্প্রতিক ট্রানজেকশন</h2>
          <button type="button" class="btn btn-outline btn-sm" onclick="switchTab('transactions')">সব দেখুন →</button>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th>Invoice ID</th>
                <th>কাস্টমার</th>
                <th>মেথড</th>
                <th>TrxID</th>
                <th>টাকা</th>
                <th>স্ট্যাটাস</th>
              </tr>
            </thead>
            <tbody>${recentHtml}</tbody>
          </table>
        </div>
      </div>
    `;
  } catch (err) {
    root.innerHTML = `<div class="card card-pad" style="color: var(--danger);">${esc(err.message)}</div>`;
  }
}

// =========================================================================
// TAB 2: TRANSACTIONS
// =========================================================================
async function renderTransactions() {
  const root = document.getElementById('pageContent');
  root.innerHTML = `
    <div class="filter-row">
      <div class="chip-group" id="txChips">
        ${['ALL', 'COMPLETED', 'SUBMITTED', 'PENDING', 'CANCELLED', 'REFUNDED']
          .map(
            (st) =>
              `<button type="button" class="filter-chip ${appState.txStatusFilter === st ? 'active' : ''}" data-st="${st}">${st}</button>`
          )
          .join('')}
      </div>
      <div style="display: flex; gap: 8px;">
        <input type="search" id="txSearchInput" class="input" style="width: 240px;" placeholder="Invoice, TrxID বা ফোন খুঁজুন..." value="${esc(appState.txSearch)}" />
        <button type="button" class="btn btn-outline btn-sm" id="txRefreshBtn">রিফ্রেশ</button>
      </div>
    </div>

    <div class="card">
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr>
              <th>Invoice ID</th>
              <th>কাস্টমার</th>
              <th>মেথড ও সেন্ডার</th>
              <th>TrxID</th>
              <th>পরিমাণ</th>
              <th>স্ট্যাটাস</th>
              <th>অ্যাকশন</th>
            </tr>
          </thead>
          <tbody id="txTableBody">
            <tr><td colspan="7" class="empty-state"><span class="spinner"></span> লোড হচ্ছে...</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  `;

  document.querySelectorAll('#txChips .filter-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.txStatusFilter = btn.dataset.st;
      renderTransactions();
    });
  });

  const searchEl = document.getElementById('txSearchInput');
  let searchTimer = null;
  searchEl.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      appState.txSearch = searchEl.value.trim();
      loadTransactionsRows();
    }, 250);
  });

  document.getElementById('txRefreshBtn').addEventListener('click', loadTransactionsRows);
  loadTransactionsRows();
}

async function loadTransactionsRows() {
  const tbody = document.getElementById('txTableBody');
  if (!tbody) return;
  try {
    const qs = new URLSearchParams({
      status: appState.txStatusFilter,
      q: appState.txSearch,
    });
    const data = await api(`/api/dashboard/invoices?${qs.toString()}`);
    const rows = data.invoices || [];
    const isAdmin = appState.user.role === 'admin';

    if (rows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-state">কোনো ট্রানজেকশন পাওয়া যায়নি।</td></tr>`;
      return;
    }

    tbody.innerHTML = rows
      .map((inv) => {
        const canApprove = isAdmin && (inv.status === 'SUBMITTED' || inv.status === 'PENDING');
        const canReject = isAdmin && (inv.status === 'SUBMITTED' || inv.status === 'PENDING');
        const canWebhook = Boolean(inv.webhook_url) && inv.status === 'COMPLETED';
        return `
          <tr>
            <td>
              <a href="/pay/${esc(inv.invoice_id)}" target="_blank" class="mono" style="color: var(--accent); font-weight: 600;">${esc(inv.invoice_id)}</a>
              <div style="font-size: 11px; color: var(--ink-muted);">${esc(inv.created_at)}</div>
            </td>
            <td>
              <div style="font-weight: 600;">${esc(inv.full_name)}</div>
              <div style="font-size: 12px; color: var(--ink-muted);">${esc(inv.email || '—')}</div>
            </td>
            <td>
              ${mfsBadge(inv.payment_method)}
              <div class="mono" style="font-size: 12px; margin-top: 3px; color: var(--ink-secondary);">${esc(inv.sender_number || '—')}</div>
            </td>
            <td class="mono" style="font-weight: 600;">${esc(inv.transaction_id || '—')}</td>
            <td class="mono" style="font-weight: 700;">${fmtBdt(inv.charged_amount)}</td>
            <td>
              ${statusBadge(inv.status)}
              ${inv.verified_by ? `<div style="font-size: 11px; color: var(--ink-muted); margin-top: 3px;">${esc(inv.verified_by)}</div>` : ''}
            </td>
            <td>
              <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                <button type="button" class="btn btn-outline btn-sm" onclick="copyText('${window.location.origin}/pay/${esc(inv.invoice_id)}', 'চেকআউট লিংক')">লিংক</button>
                ${canApprove ? `<button type="button" class="btn btn-primary btn-sm" onclick="invAction('${esc(inv.invoice_id)}', 'approve')">অ্যাপ্রুভ</button>` : ''}
                ${canReject ? `<button type="button" class="btn btn-danger btn-sm" onclick="invAction('${esc(inv.invoice_id)}', 'reject')">বাতিল</button>` : ''}
                ${canWebhook ? `<button type="button" class="btn btn-outline btn-sm" onclick="invAction('${esc(inv.invoice_id)}', 'resend-webhook')">Webhook</button>` : ''}
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-state" style="color: var(--danger);">${esc(err.message)}</td></tr>`;
  }
}

window.invAction = async function (invoiceId, action) {
  try {
    const res = await api(`/api/dashboard/invoices/${encodeURIComponent(invoiceId)}/${action}`, {
      method: 'POST',
    });
    if (action === 'resend-webhook') {
      toast(res.webhook?.success ? `Webhook সফল (HTTP ${res.webhook.statusCode})` : `Webhook ব্যর্থ (${res.webhook?.statusCode || 'Error'})`, res.webhook?.success ? 'success' : 'error');
    } else {
      toast(`ইনভয়েস ${invoiceId} আপডেট হয়েছে`, 'success');
    }
    loadTransactionsRows();
  } catch (err) {
    toast(err.message, 'error');
  }
};

// =========================================================================
// TAB 3: ANDROID SMS AUTO-VERIFICATION HUB
// =========================================================================
async function renderSmsHub() {
  const root = document.getElementById('pageContent');
  root.innerHTML = `<div class="empty-state"><span class="spinner"></span> SMS হাব লোড হচ্ছে...</div>`;

  try {
    const data = await api('/api/dashboard/sms');
    const logs = data.sms_logs || [];

    const guideContent = {
      niloypay_apk: `১. উপরের "NiloyPay-Gateway.apk ডাউনলোড করুন" বাটনে ক্লিক করে আপনার ফোনে ইনস্টল করুন।
২. অ্যাপটি ওপেন করে "SMS পারমিশন দিন" ও "ব্যাটারি অপটিমাইজ অফ" বাটনে চাপুন।
৩. নিচের Webhook URL (Token সহ) কপি করে অ্যাপের URL বক্সে পেস্ট করুন — Token অটোমেটিক বসে যাবে!
   ${data.webhook_url_with_token}
৪. "সেভ ও অটো-সিঙ্ক সার্ভিস চালু করুন" চাপুন এবং "কানেকশন টেস্ট" দিয়ে কনফার্ম করুন।
৫. অ্যাপের ২য় ট্যাব ("গেটওয়ে ড্যাশবোর্ড") থেকেই আপনি পুরো অ্যাডমিন প্যানেল চালাতে পারবেন!`,
      smsforwarder: `১. Android ফোনে "SMS Forwarder" অ্যাপ ইনস্টল করুন।
২. নতুন Forwarding Rule তৈরি করুন → Sender Filter: bKash, NAGAD, 16216, upay
৩. Destination Type: Webhook (HTTP POST)
৪. Webhook URL বসান:
   ${data.webhook_url_with_token}
৫. Body (JSON):
   {"sender": "%from%", "message": "%text%", "device": "My Android"}`,
      macrodroid: `১. MacroDroid অ্যাপে নতুন Macro তৈরি করুন।
২. Trigger: SMS Received (Any / bKash, NAGAD, 16216, upay)
৩. Action: HTTP Request → Method: POST
   URL: ${data.webhook_url}
   Header: X-SMS-TOKEN: ${data.sms_webhook_token}
   Content-Type: application/json
   Body: {"sender": "{sms_number}", "message": "{sms_message}", "device": "MacroDroid"}`,
      tasker: `১. Tasker-এ Profile তৈরি করুন: Event → Phone → Received Text
২. Task Action: Net → HTTP Request (POST)
   URL: ${data.webhook_url_with_token}
   Headers: Content-Type: application/json
   Body: {"sender": "%SMSRF", "message": "%SMSRB", "device": "Tasker"}`,
    };
    if (!guideContent[appState.smsGuideApp]) appState.smsGuideApp = 'niloypay_apk';

    const logsHtml =
      logs.length === 0
        ? `<tr><td colspan="7" class="empty-state">এখনো কোনো SMS আসেনি। উপরের Webhook URL Android অ্যাপে সেটআপ করুন অথবা ডানপাশের Simulator দিয়ে টেস্ট করুন!</td></tr>`
        : logs
            .map(
              (row) => `
                <tr>
                  <td>${mfsBadge(row.provider)}<div style="font-size: 11px; color: var(--ink-muted); margin-top: 2px;">${esc(row.sender_address || row.device_name)}</div></td>
                  <td class="mono" style="font-weight: 700;">${row.parsed_amount ? fmtBdt(row.parsed_amount) : '—'}</td>
                  <td class="mono" style="font-weight: 600;">${esc(row.parsed_trx_id || '—')}</td>
                  <td class="mono">${esc(row.parsed_sender_number || '—')}</td>
                  <td style="max-width: 280px; font-size: 12.5px; color: var(--ink-secondary);">${esc(row.raw_message)}</td>
                  <td>
                    ${statusBadge(row.status)}
                    ${row.matched_invoice_id ? `<div class="mono" style="font-size: 11px; color: var(--accent); margin-top: 2px;">${esc(row.matched_invoice_id)}</div>` : ''}
                  </td>
                  <td>
                    <button type="button" class="btn btn-ghost btn-sm" onclick="deleteSms(${row.id})">মুছুন</button>
                  </td>
                </tr>
              `
            )
            .join('');

    root.innerHTML = `
      <div class="card card-pad" style="margin-bottom: 20px; display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; background: var(--accent-soft); border-color: var(--accent-border);">
        <div>
          <strong style="display: block; font-size: 15.5px; color: #065F46;">অফিশিয়াল NiloyPay Gateway Android APK (v1.0.0)</strong>
          <span style="font-size: 13.5px; color: #047857;">আলাদা কোনো থার্ড-পার্টি অ্যাপ ছাড়াই সরাসরি ব্যাকগ্রাউন্ডে bKash, Nagad, Rocket ও Upay অটো SMS ভেরিফিকেশন + বিল্ট-ইন অ্যাডমিন ড্যাশবোর্ড।</span>
        </div>
        <a href="/downloads/NiloyPay-Gateway.apk" download class="btn btn-primary">NiloyPay-Gateway.apk ডাউনলোড করুন</a>
      </div>

      <div class="two-col" style="margin-bottom: 22px;">
        <div class="card">
          <div class="card-header">
            <h2>Android SMS অটো-সিঙ্ক সেটআপ</h2>
            <button type="button" class="btn btn-outline btn-sm" id="rotateSmsTokenBtn">টোকেন রিসেট</button>
          </div>
          <div class="card-body">
            <div class="field">
              <label>Webhook URL (Token সহ — সরাসরি কপি করে APK-তে পেস্ট করুন)</label>
              <div class="copy-box">
                <code>${esc(data.webhook_url_with_token)}</code>
                <button type="button" class="btn btn-primary btn-sm" onclick="copyText('${esc(data.webhook_url_with_token)}', 'Webhook URL')">কপি</button>
              </div>
            </div>
            <div class="field">
              <label>Secret Header Token (X-SMS-TOKEN)</label>
              <div class="copy-box">
                <code>${esc(data.sms_webhook_token)}</code>
                <button type="button" class="btn btn-outline btn-sm" onclick="copyText('${esc(data.sms_webhook_token)}', 'SMS Token')">কপি</button>
              </div>
            </div>

            <div class="chip-group" style="margin: 14px 0 6px;">
              <button type="button" class="filter-chip ${appState.smsGuideApp === 'niloypay_apk' ? 'active' : ''}" data-guide="niloypay_apk">NiloyPay APK</button>
              <button type="button" class="filter-chip ${appState.smsGuideApp === 'smsforwarder' ? 'active' : ''}" data-guide="smsforwarder">SMS Forwarder</button>
              <button type="button" class="filter-chip ${appState.smsGuideApp === 'macrodroid' ? 'active' : ''}" data-guide="macrodroid">MacroDroid</button>
              <button type="button" class="filter-chip ${appState.smsGuideApp === 'tasker' ? 'active' : ''}" data-guide="tasker">Tasker</button>
            </div>
            <pre class="code-pre" id="smsGuidePre">${esc(guideContent[appState.smsGuideApp])}</pre>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2>লাইভ SMS পার্সার ও অটো-ম্যাচ সিমুলেটর</h2>
            <span class="badge badge-info">Admin Test</span>
          </div>
          <div class="card-body">
            <p class="help-text" style="margin: 0 0 12px;">যেকোনো bKash, Nagad, Rocket বা Upay SMS টেস্ট করে দেখুন পার্সার সঠিকভাবে TrxID ও টাকা ডিটেক্ট করে পেন্ডিং ইনভয়েস অটো-ভেরিফাই করছে কিনা।</p>
            <div class="chip-group" style="margin-bottom: 12px;">
              <button type="button" class="filter-chip" data-preset="bkash">bKash নমুনা</button>
              <button type="button" class="filter-chip" data-preset="nagad">Nagad নমুনা</button>
              <button type="button" class="filter-chip" data-preset="rocket">Rocket নমুনা</button>
              <button type="button" class="filter-chip" data-preset="upay">Upay নমুনা</button>
            </div>
            <form id="smsSimForm">
              <div class="field">
                <label for="simSender">SMS Sender Address</label>
                <input type="text" id="simSender" class="input mono" value="bKash" required />
              </div>
              <div class="field">
                <label for="simMessage">SMS মেসেজ টেক্সট</label>
                <textarea id="simMessage" class="textarea mono" style="font-size: 12.5px;" required>You have received Tk 500.00 from 01712345678. Ref Order. Fee Tk 0.00. Balance Tk 12,450.00. TrxID BKA9X2M4P1 at 01/01/2027 14:22</textarea>
              </div>
              <button type="submit" class="btn btn-dark btn-block" id="simSmsBtn">SMS পাঠিয়ে পার্স ও ম্যাচ টেস্ট করুন</button>
            </form>
            <div id="simResultBox" style="margin-top: 12px;"></div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2>রিসিভ হওয়া SMS লগ</h2>
          <button type="button" class="btn btn-outline btn-sm" onclick="renderSmsHub()">রিফ্রেশ</button>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th>প্রোভাইডার</th>
                <th>টাকা</th>
                <th>পার্সড TrxID</th>
                <th>সেন্ডার</th>
                <th>মেসেজ</th>
                <th>স্ট্যাটাস</th>
                <th></th>
              </tr>
            </thead>
            <tbody>${logsHtml}</tbody>
          </table>
        </div>
      </div>
    `;

    document.querySelectorAll('[data-guide]').forEach((btn) => {
      btn.addEventListener('click', () => {
        appState.smsGuideApp = btn.dataset.guide;
        document.querySelectorAll('[data-guide]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById('smsGuidePre').textContent = guideContent[appState.smsGuideApp];
      });
    });

    const PRESETS = {
      bkash: {
        sender: 'bKash',
        msg: 'You have received Tk 500.00 from 01712345678. Ref Shop. Fee Tk 0.00. Balance Tk 12,450.00. TrxID BKA7M8N9P2 at 01/01/2027 14:22',
      },
      nagad: {
        sender: 'NAGAD',
        msg: 'Money Received. Amount: Tk 500.00 Sender: 01812345678 Ref: N/A TxnID: 72K8M9P4 Balance: Tk 2,500.00',
      },
      rocket: {
        sender: '16216',
        msg: 'Tk500.00 received from A/C:017123456789 Fee:Tk0.00, Your A/C Balance: Tk8,200.00 TxnId:4928174639 Date:01-JAN-27',
      },
      upay: {
        sender: 'upay',
        msg: 'You have received Tk. 500.00 from 01912345678. Balance is Tk. 4,500.00. TrxID: UP92837461',
      },
    };

    document.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = PRESETS[btn.dataset.preset];
        document.getElementById('simSender').value = p.sender;
        document.getElementById('simMessage').value = p.msg;
      });
    });

    document.getElementById('rotateSmsTokenBtn').addEventListener('click', async () => {
      if (!confirm('SMS Webhook Token রিসেট করলে আপনার Android অ্যাপে নতুন URL আপডেট করতে হবে। নিশ্চিত?')) return;
      try {
        await api('/api/dashboard/settings/rotate-sms-token', { method: 'POST' });
        toast('নতুন SMS Token তৈরি হয়েছে', 'success');
        renderSmsHub();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    document.getElementById('smsSimForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('simSmsBtn');
      btn.disabled = true;
      try {
        const res = await api('/api/dashboard/sms/simulate', {
          method: 'POST',
          body: JSON.stringify({
            sender: document.getElementById('simSender').value.trim(),
            message: document.getElementById('simMessage').value.trim(),
          }),
        });
        toast(
          res.matched_invoice_id
            ? `অটো-ম্যাচ সফল! ইনভয়েস ${res.matched_invoice_id} COMPLETED হয়েছে`
            : `SMS সেভ হয়েছে (${res.parsed.provider.toUpperCase()} • TrxID: ${res.parsed.trxId || 'N/A'})`,
          'success'
        );
        renderSmsHub();
      } catch (err) {
        toast(err.message, 'error');
        btn.disabled = false;
      }
    });
  } catch (err) {
    root.innerHTML = `<div class="card card-pad" style="color: var(--danger);">${esc(err.message)}</div>`;
  }
}

window.deleteSms = async function (id) {
  try {
    await api(`/api/dashboard/sms/${id}`, { method: 'DELETE' });
    toast('SMS লগ মুছে ফেলা হয়েছে', 'success');
    renderSmsHub();
  } catch (err) {
    toast(err.message, 'error');
  }
};

// =========================================================================
// TAB 4: PAYMENT METHODS (MFS)
// =========================================================================
async function renderMethods() {
  const root = document.getElementById('pageContent');
  root.innerHTML = `<div class="empty-state"><span class="spinner"></span> মেথড লোড হচ্ছে...</div>`;

  try {
    const data = await api('/api/dashboard/methods');
    const methods = data.methods || [];

    root.innerHTML = `
      <div class="methods-grid">
        ${methods
          .map(
            (m) => `
              <form class="card card-pad method-form" data-code="${esc(m.code)}">
                <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 16px;">
                  <div style="display: flex; align-items: center; gap: 10px;">
                    ${mfsBadge(m.code)}
                    <strong>${esc(m.display_name)} (${esc(m.bn_name)})</strong>
                  </div>
                  <label style="display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; cursor: pointer;">
                    <input type="checkbox" name="active" ${m.active ? 'checked' : ''} /> সক্রিয়
                  </label>
                </div>

                <div class="field">
                  <label>রিসিভিং অ্যাকাউন্ট নম্বর</label>
                  <input type="text" name="account_number" class="input mono" value="${esc(m.account_number)}" required />
                </div>

                <div class="two-col" style="gap: 12px;">
                  <div class="field">
                    <label>অ্যাকাউন্টের ধরন</label>
                    <select name="account_type" class="select">
                      ${['Personal (Send Money)', 'Merchant (Payment)', 'Agent (Cash Out)']
                        .map((t) => `<option value="${t}" ${m.account_type === t ? 'selected' : ''}>${t}</option>`)
                        .join('')}
                    </select>
                  </div>
                  <div class="field">
                    <label>USSD কোড</label>
                    <input type="text" name="ussd_code" class="input mono" value="${esc(m.ussd_code)}" />
                  </div>
                </div>

                <div class="field">
                  <label>অতিরিক্ত চার্জ / ফি (%)</label>
                  <input type="number" name="fee_percent" class="input mono" min="0" max="25" step="0.1" value="${Number(m.fee_percent || 0)}" />
                </div>

                <div class="field">
                  <label>কাস্টমার নির্দেশনা (চেকআউটে দেখাবে)</label>
                  <textarea name="instructions" class="textarea">${esc(m.instructions)}</textarea>
                </div>

                <button type="submit" class="btn btn-primary btn-block">সেভ করুন</button>
              </form>
            `
          )
          .join('')}
      </div>
    `;

    document.querySelectorAll('.method-form').forEach((form) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const code = form.dataset.code;
        const fd = new FormData(form);
        try {
          await api(`/api/dashboard/methods/${encodeURIComponent(code)}`, {
            method: 'PUT',
            body: JSON.stringify({
              active: form.querySelector('[name="active"]').checked,
              account_number: fd.get('account_number'),
              account_type: fd.get('account_type'),
              ussd_code: fd.get('ussd_code'),
              fee_percent: Number(fd.get('fee_percent') || 0),
              instructions: fd.get('instructions'),
            }),
          });
          toast(`${code.toUpperCase()} সেটিংস সংরক্ষিত হয়েছে`, 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  } catch (err) {
    root.innerHTML = `<div class="card card-pad" style="color: var(--danger);">${esc(err.message)}</div>`;
  }
}

// =========================================================================
// TAB 5: PAYMENT LINKS
// =========================================================================
async function renderLinks() {
  const root = document.getElementById('pageContent');
  root.innerHTML = `<div class="empty-state"><span class="spinner"></span> লোড হচ্ছে...</div>`;

  try {
    const data = await api('/api/dashboard/links');
    const links = data.links || [];

    const rowsHtml =
      links.length === 0
        ? `<tr><td colspan="5" class="empty-state">কোনো পেমেন্ট লিংক নেই।</td></tr>`
        : links
            .map((l) => {
              const fullUrl = `${data.origin}/p/${l.slug}`;
              return `
                <tr>
                  <td>
                    <div style="font-weight: 700;">${esc(l.title)}</div>
                    <a href="/p/${esc(l.slug)}" target="_blank" class="mono" style="font-size: 12px; color: var(--accent);">/p/${esc(l.slug)}</a>
                  </td>
                  <td class="mono" style="font-weight: 600;">
                    ${l.allow_custom_amount ? (l.amount > 0 ? `${fmtBdt(l.amount)} (Custom OK)` : 'Custom Amount') : fmtBdt(l.amount)}
                  </td>
                  <td class="tabular">${l.views_count} ভিউ / <strong>${l.paid_count} পেইড</strong></td>
                  <td>${l.active ? '<span class="badge badge-success">Active</span>' : '<span class="badge badge-neutral">Off</span>'}</td>
                  <td>
                    <div style="display: flex; gap: 6px;">
                      <button type="button" class="btn btn-outline btn-sm" onclick="copyText('${esc(fullUrl)}', 'পেমেন্ট লিংক')">কপি</button>
                      <a href="/p/${esc(l.slug)}" target="_blank" class="btn btn-outline btn-sm">ওপেন</a>
                      <button type="button" class="btn btn-danger btn-sm" onclick="deleteLink(${l.id})">মুছুন</button>
                    </div>
                  </td>
                </tr>
              `;
            })
            .join('');

    root.innerHTML = `
      <div class="two-col" style="grid-template-columns: 0.9fr 1.4fr; align-items: start;">
        <div class="card card-pad">
          <h2 style="margin: 0 0 16px; font-size: 16px;">নতুন পেমেন্ট লিংক তৈরি করুন</h2>
          <form id="createLinkForm">
            <div class="field">
              <label for="lkTitle">টাইটেল</label>
              <input type="text" id="lkTitle" class="input" placeholder="যেমন: Monthly Subscription" required />
            </div>
            <div class="field">
              <label for="lkSlug">কাস্টম স্লাগ (ঐচ্ছিক)</label>
              <input type="text" id="lkSlug" class="input mono" placeholder="monthly-sub" />
            </div>
            <div class="field">
              <label for="lkAmount">টাকার পরিমাণ (BDT ৳)</label>
              <input type="number" id="lkAmount" class="input mono" min="0" step="0.01" value="500" />
            </div>
            <div class="field">
              <label style="justify-content: flex-start; gap: 8px; cursor: pointer;">
                <input type="checkbox" id="lkCustom" /> কাস্টমার নিজের মতো টাকা লিখতে পারবে (Open Amount)
              </label>
            </div>
            <div class="field">
              <label for="lkDesc">বিবরণ</label>
              <textarea id="lkDesc" class="textarea" placeholder="কাস্টমারের জন্য সংক্ষিপ্ত বিবরণ..."></textarea>
            </div>
            <div class="field">
              <label for="lkRedirect">পেমেন্ট শেষে Redirect URL (ঐচ্ছিক)</label>
              <input type="url" id="lkRedirect" class="input" placeholder="https://yoursite.com/success" />
            </div>
            <button type="submit" class="btn btn-primary btn-block">পেমেন্ট লিংক তৈরি করুন</button>
          </form>
        </div>

        <div class="card">
          <div class="card-header"><h2>আপনার পেমেন্ট লিংকসমূহ</h2></div>
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>লিংক</th>
                  <th>পরিমাণ</th>
                  <th>পারফরম্যান্স</th>
                  <th>স্ট্যাটাস</th>
                  <th>অ্যাকশন</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    document.getElementById('createLinkForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/dashboard/links', {
          method: 'POST',
          body: JSON.stringify({
            title: document.getElementById('lkTitle').value.trim(),
            slug: document.getElementById('lkSlug').value.trim(),
            amount: Number(document.getElementById('lkAmount').value || 0),
            allow_custom_amount: document.getElementById('lkCustom').checked,
            description: document.getElementById('lkDesc').value.trim(),
            redirect_url: document.getElementById('lkRedirect').value.trim(),
          }),
        });
        await copyText(res.url, 'নতুন পেমেন্ট লিংক');
        toast('পেমেন্ট লিংক তৈরি হয়েছে!', 'success');
        renderLinks();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  } catch (err) {
    root.innerHTML = `<div class="card card-pad" style="color: var(--danger);">${esc(err.message)}</div>`;
  }
}

window.deleteLink = async function (id) {
  if (!confirm('পেমেন্ট লিংকটি মুছে ফেলতে চান?')) return;
  try {
    await api(`/api/dashboard/links/${id}`, { method: 'DELETE' });
    toast('লিংক মুছে ফেলা হয়েছে', 'success');
    renderLinks();
  } catch (err) {
    toast(err.message, 'error');
  }
};

// =========================================================================
// TAB 6: API KEYS & WEBHOOKS
// =========================================================================
async function renderApiKeys() {
  const root = document.getElementById('pageContent');
  root.innerHTML = `<div class="empty-state"><span class="spinner"></span> API ডাটা লোড হচ্ছে...</div>`;

  try {
    const [keysData, whData] = await Promise.all([
      api('/api/dashboard/keys'),
      api('/api/dashboard/webhooks'),
    ]);
    appState.keysData = keysData;
    const keys = keysData.keys || [];
    const webhooks = whData.webhooks || [];

    const keysHtml =
      keys.length === 0
        ? `<tr><td colspan="5" class="empty-state">কোনো API Key নেই।</td></tr>`
        : keys
            .map(
              (k) => `
                <tr>
                  <td>
                    <div style="font-weight: 700;">${esc(k.label)}</div>
                    <div style="font-size: 11.5px; color: var(--ink-muted);">${k.request_count} রিকোয়েস্ট</div>
                  </td>
                  <td>
                    <div class="copy-box" style="max-width: 310px;">
                      <code>${esc(k.api_key)}</code>
                      <button type="button" class="btn btn-outline btn-sm" onclick="copyText('${esc(k.api_key)}', 'API Key')">কপি</button>
                    </div>
                  </td>
                  <td>${k.status === 'active' ? '<span class="badge badge-success">Active</span>' : '<span class="badge badge-danger">Disabled</span>'}</td>
                  <td style="font-size: 12px; color: var(--ink-muted);">${esc(k.last_used_at || 'ব্যবহৃত হয়নি')}</td>
                  <td>
                    <div style="display: flex; gap: 6px;">
                      <button type="button" class="btn btn-outline btn-sm" onclick="toggleKey(${k.id})">${k.status === 'active' ? 'বন্ধ' : 'চালু'}</button>
                      <button type="button" class="btn btn-danger btn-sm" onclick="deleteKey(${k.id})">মুছুন</button>
                    </div>
                  </td>
                </tr>
              `
            )
            .join('');

    const whHtml =
      webhooks.length === 0
        ? `<tr><td colspan="5" class="empty-state">এখনো কোনো Webhook ডেলিভারি লগ নেই।</td></tr>`
        : webhooks
            .map(
              (w) => `
                <tr>
                  <td class="mono" style="font-weight: 600;">${esc(w.invoice_id)}</td>
                  <td class="mono" style="font-size: 12px; max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${esc(w.url)}</td>
                  <td>${w.success ? `<span class="badge badge-success">HTTP ${w.status_code}</span>` : `<span class="badge badge-danger">Failed (${w.status_code || 'ERR'})</span>`}</td>
                  <td style="font-size: 12px; color: var(--ink-secondary); max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${esc(w.response_body || '—')}</td>
                  <td class="mono" style="font-size: 11.5px; color: var(--ink-muted);">${esc(w.created_at)}</td>
                </tr>
              `
            )
            .join('');

    root.innerHTML = `
      <div class="two-col" style="margin-bottom: 22px;">
        <div class="card card-pad">
          <h2 style="margin: 0 0 8px; font-size: 16px;">UddoktaPay / Niloy Mods API এন্ডপয়েন্ট</h2>
          <p class="help-text" style="margin: 0 0 14px;">আপনার Niloy Mods বা যেকোনো UddoktaPay-সাপোর্টেড সাইটের External Gateway সেটিংসে নিচের URL এবং আপনার API Key বসান:</p>
          <div class="field">
            <label>Create Checkout URL (POST)</label>
            <div class="copy-box">
              <code>${esc(keysData.endpoints.checkout_v2)}</code>
              <button type="button" class="btn btn-primary btn-sm" onclick="copyText('${esc(keysData.endpoints.checkout_v2)}', 'Checkout API URL')">কপি</button>
            </div>
          </div>
          <div class="field">
            <label>Verify Payment URL (POST)</label>
            <div class="copy-box">
              <code>${esc(keysData.endpoints.verify_payment)}</code>
              <button type="button" class="btn btn-outline btn-sm" onclick="copyText('${esc(keysData.endpoints.verify_payment)}', 'Verify API URL')">কপি</button>
            </div>
          </div>

          <hr style="border: none; border-top: 1px solid var(--border); margin: 18px 0;" />

          <h3 style="margin: 0 0 12px; font-size: 14.5px;">নতুন API Key তৈরি করুন</h3>
          <form id="createKeyForm" style="display: flex; gap: 8px; flex-wrap: wrap;">
            <input type="text" id="newKeyLabel" class="input" style="flex: 1; min-width: 180px;" placeholder="যেমন: Niloy Mods Live" required />
            <button type="submit" class="btn btn-dark">+ Key তৈরি করুন</button>
          </form>
        </div>

        <div class="card card-pad">
          <h2 style="margin: 0 0 8px; font-size: 16px;">লাইভ API চেকআউট টেস্টার</h2>
          <p class="help-text" style="margin: 0 0 14px;">সরাসরি আপনার API Key দিয়ে <code class="mono">POST /api/checkout-v2</code> কল করে চেকআউট লিংক তৈরি টেস্ট করুন।</p>
          <form id="apiTesterForm">
            <div class="field">
              <label for="testerKey">API Key নির্বাচন করুন</label>
              <select id="testerKey" class="select mono">
                ${keys
                  .filter((k) => k.status === 'active')
                  .map((k) => `<option value="${esc(k.api_key)}">${esc(k.label)} (${esc(k.api_key.slice(0, 14))}...)</option>`)
                  .join('')}
              </select>
            </div>
            <div class="two-col" style="gap: 10px;">
              <div class="field">
                <label for="testerAmount">Amount (BDT)</label>
                <input type="number" id="testerAmount" class="input mono" value="350" min="1" required />
              </div>
              <div class="field">
                <label for="testerName">Customer Name</label>
                <input type="text" id="testerName" class="input" value="API Test User" required />
              </div>
            </div>
            <button type="submit" class="btn btn-primary btn-block" id="runApiTestBtn">POST /api/checkout-v2 টেস্ট করুন</button>
          </form>
          <div id="apiTestOutput"></div>
        </div>
      </div>

      <div class="card" style="margin-bottom: 22px;">
        <div class="card-header"><h2>আপনার API Keys</h2></div>
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th>লেবেল</th>
                <th>API Key</th>
                <th>স্ট্যাটাস</th>
                <th>সর্বশেষ ব্যবহার</th>
                <th>অ্যাকশন</th>
              </tr>
            </thead>
            <tbody>${keysHtml}</tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h2>Webhook ডেলিভারি লগ</h2></div>
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th>Invoice ID</th>
                <th>Webhook URL</th>
                <th>রেসপন্স কোড</th>
                <th>বডি</th>
                <th>সময়</th>
              </tr>
            </thead>
            <tbody>${whHtml}</tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('createKeyForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/dashboard/keys', {
          method: 'POST',
          body: JSON.stringify({ label: document.getElementById('newKeyLabel').value.trim() }),
        });
        toast('নতুন API Key তৈরি হয়েছে', 'success');
        renderApiKeys();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    document.getElementById('apiTesterForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const key = document.getElementById('testerKey').value;
      if (!key) return toast('কোনো সক্রিয় API Key নেই', 'error');
      const out = document.getElementById('apiTestOutput');
      try {
        const res = await fetch('/api/checkout-v2', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'RT-UDDOKTAPAY-API-KEY': key,
          },
          body: JSON.stringify({
            full_name: document.getElementById('testerName').value.trim(),
            email: 'tester@niloypay.shop',
            amount: String(document.getElementById('testerAmount').value),
            metadata: { source: 'dashboard_api_tester' },
            redirect_url: `${window.location.origin}/admin`,
            cancel_url: `${window.location.origin}/admin`,
          }),
        });
        const json = await res.json();
        out.innerHTML = `
          <pre class="code-pre">${esc(JSON.stringify(json, null, 2))}</pre>
          ${json.payment_url ? `<a href="${esc(json.payment_url)}" target="_blank" class="btn btn-outline btn-sm btn-block" style="margin-top: 8px;">তৈরি হওয়া চেকআউট পেজ ওপেন করুন →</a>` : ''}
        `;
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  } catch (err) {
    root.innerHTML = `<div class="card card-pad" style="color: var(--danger);">${esc(err.message)}</div>`;
  }
}

window.toggleKey = async function (id) {
  try {
    await api(`/api/dashboard/keys/${id}/toggle`, { method: 'POST' });
    toast('API Key স্ট্যাটাস আপডেট হয়েছে', 'success');
    renderApiKeys();
  } catch (err) {
    toast(err.message, 'error');
  }
};

window.deleteKey = async function (id) {
  if (!confirm('এই API Key মুছে ফেললে এটি দিয়ে চলা সাইটগুলোতে পেমেন্ট বন্ধ হয়ে যাবে। নিশ্চিত?')) return;
  try {
    await api(`/api/dashboard/keys/${id}`, { method: 'DELETE' });
    toast('API Key মুছে ফেলা হয়েছে', 'success');
    renderApiKeys();
  } catch (err) {
    toast(err.message, 'error');
  }
};

// =========================================================================
// TAB 7: PREMIUM PLANS & BILLING (FREE TRIAL + 1 MONTH / 6 MONTHS / 1 YEAR)
// =========================================================================
async function renderBilling() {
  const root = document.getElementById('pageContent');
  root.innerHTML = `<div class="empty-state"><span class="spinner"></span> প্রিমিয়াম প্ল্যান লোড হচ্ছে...</div>`;

  try {
    const data = await api('/api/dashboard/billing');
    const isAdmin = appState.user.role === 'admin';
    const sub = data.subscription || {};
    const plans = data.plans || [];
    const history = data.history || [];
    const merchants = data.merchants || [];

    const historyRows =
      history.length === 0
        ? `<tr><td colspan="${isAdmin ? 6 : 5}" class="empty-state">এখনো কোনো প্রিমিয়াম সাবস্ক্রিপশন হিস্ট্রি নেই।</td></tr>`
        : history
            .map(
              (h) => `
                <tr>
                  ${isAdmin ? `<td><div style="font-weight: 600;">${esc(h.user_name)}</div><div style="font-size: 12px; color: var(--ink-muted);">${esc(h.user_email)}</div></td>` : ''}
                  <td><strong>${esc(h.plan_name)}</strong> <span class="badge badge-neutral">${h.duration_days} দিন</span></td>
                  <td class="mono" style="font-weight: 700;">${fmtBdt(h.amount)}</td>
                  <td class="mono" style="font-size: 12px;">${esc(String(h.starts_at || '').slice(0, 10))} → ${esc(String(h.expires_at || '').slice(0, 10))}</td>
                  <td class="mono" style="font-size: 12px;">${esc(h.invoice_id || '—')}</td>
                  <td>${statusBadge(h.status)}</td>
                </tr>
              `
            )
            .join('');

    if (!isAdmin) {
      // MERCHANT BILLING VIEW (Matches YourPay Plans: Free Trial + 1 Month / 6 Months / 1 Year tabs)
      const statusCardHtml = sub.active
        ? `
          <div class="card card-pad" style="margin-bottom: 20px; background: var(--accent-soft); border-color: var(--accent-border); display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;">
            <div>
              <span class="badge badge-success" style="margin-bottom: 6px;">Active Plan</span>
              <h2 style="margin: 0; font-size: 20px; color: var(--accent-hover);">${esc(sub.plan_name)}</h2>
              <p style="margin: 4px 0 0; font-size: 13.5px; color: var(--ink-secondary);">
                মেয়াদ শেষ: <strong class="mono">${esc(String(sub.expires_at || '').slice(0, 10))}</strong> • বাকি আছে <strong>${sub.days_remaining} দিন</strong> • API Key লিমিট: <strong>${sub.max_api_keys > 0 ? sub.max_api_keys + 'টি' : 'আনলিমিটেড'}</strong>
              </p>
            </div>
            <span class="badge badge-neutral">রিনিউ করলে বর্তমান মেয়াদের সাথে নতুন দিন যোগ হবে</span>
          </div>
        `
        : `
          <div class="card card-pad" style="margin-bottom: 20px; background: var(--warning-soft); border-color: #FDE68A; display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;">
            <div>
              <span class="badge badge-warning" style="margin-bottom: 6px;">No Active Plan</span>
              <h2 style="margin: 0; font-size: 19px; color: #92400E;">আপনার কোনো প্যাকেজ চালু নেই</h2>
              <p style="margin: 4px 0 0; font-size: 13.5px; color: #92400E;">ফ্রি ট্রায়াল নিন অথবা নিচ থেকে ১ মাস, ৬ মাস বা ১ বছরের প্রিমিয়াম প্যাকেজ bKash/Nagad দিয়ে চালু করুন।</p>
            </div>
          </div>
        `;

      const trialPlan = plans.find((p) => p.billing_group === 'trial');
      const groupPlans = plans.filter((p) => p.billing_group === appState.billingGroup);

      const trialCardHtml = trialPlan
        ? `
          <div class="card card-pad" style="margin-bottom: 20px; display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;">
            <div style="display: flex; align-items: center; gap: 14px;">
              <span style="width: 44px; height: 44px; border-radius: 12px; background: #eef2fb; display: inline-flex; align-items: center; justify-content: center; font-size: 22px;">${esc(trialPlan.icon || '🎁')}</span>
              <div>
                <strong style="font-size: 16px;">${esc(trialPlan.bn_name)} (৳0 / 1 day)</strong>
                <div style="font-size: 13px; color: var(--ink-muted);">${esc(trialPlan.subtitle || 'টাকা না দিয়েই চালিয়ে দেখুন।')}</div>
              </div>
            </div>
            <button type="button" class="btn btn-outline" onclick="subscribeToPlan('free_trial', this)">ফ্রি ট্রায়াল চালু করুন →</button>
          </div>
        `
        : '';

      const planCardsHtml = groupPlans
        .map((p) => {
          const saved = p.original_price > p.price ? Math.round(p.original_price - p.price) : 0;
          const isGold = p.tier_style === 't1' || p.is_popular;
          const isPlat = p.tier_style === 't2';
          const borderStyle = p.is_popular
            ? 'border: 2px solid var(--accent); box-shadow: var(--shadow-md);'
            : isPlat
            ? 'border: 1.5px solid #fcd9a0;'
            : '';
          const btnStyle = isPlat
            ? 'background: linear-gradient(135deg, #f59e0b, #d97706); color: #fff;'
            : isGold
            ? ''
            : 'background: #eef2fb; color: #0f172a;';
          const feats = (p.features || [])
            .map((f) => `<li style="display: flex; gap: 8px; font-size: 13.5px; color: var(--ink-secondary);"><span style="color: ${isPlat ? '#b45309' : 'var(--accent)'}; font-weight: 800;">✓</span><span>${esc(f)}</span></li>`)
            .join('');
          return `
            <div class="card card-pad" style="display: flex; flex-direction: column; ${borderStyle}">
              <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px;">
                <div style="display: flex; align-items: center; gap: 10px;">
                  <span style="font-size: 20px;">${esc(p.icon || '🚀')}</span>
                  <h3 style="margin: 0; font-size: 18px; color: ${isPlat ? '#b45309' : isGold ? '#3730a3' : 'var(--ink-primary)'};">${esc(p.bn_name)}</h3>
                </div>
                ${p.is_popular ? `<span class="badge badge-info">${esc(p.badge || 'জনপ্রিয়')}</span>` : ''}
              </div>
              <div style="font-size: 12.5px; color: var(--ink-muted); margin-bottom: 10px;">${esc(p.subtitle || '')}</div>
              ${saved > 0 ? `<div style="display: flex; gap: 8px; align-items: center;"><span class="mono" style="font-size: 13px; color: var(--ink-muted); text-decoration: line-through;">৳${Number(p.original_price).toLocaleString('en-BD')}</span><span class="badge badge-success">৳${saved} সাশ্রয়</span></div>` : ''}
              <div style="margin: 6px 0 14px; display: flex; align-items: baseline; gap: 6px;">
                <span class="mono" style="font-size: 30px; font-weight: 800;">৳${Number(p.price).toLocaleString('en-BD')}</span>
                <span style="font-size: 13px; color: var(--ink-muted);">/ ${p.duration_days} দিন</span>
              </div>
              <ul style="list-style: none; padding: 14px 0 0; margin: 0 0 20px; border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 9px; flex: 1;">
                ${feats}
              </ul>
              <button type="button" class="btn ${isGold ? 'btn-primary' : ''} btn-block" style="${btnStyle}" onclick="subscribeToPlan('${esc(p.code)}', this)">
                ${sub.active ? 'রিনিউ / আপগ্রেড করুন →' : 'Get Started Now →'}
              </button>
            </div>
          `;
        })
        .join('');

      root.innerHTML = `
        ${statusCardHtml}
        ${trialCardHtml}
        <div class="chip-group" style="margin-bottom: 16px;">
          <button type="button" class="filter-chip ${appState.billingGroup === 'monthly' ? 'active' : ''}" data-bg="monthly">১ মাস (Monthly)</button>
          <button type="button" class="filter-chip ${appState.billingGroup === 'half_yearly' ? 'active' : ''}" data-bg="half_yearly">৬ মাস (Save 20%)</button>
          <button type="button" class="filter-chip ${appState.billingGroup === 'yearly' ? 'active' : ''}" data-bg="yearly">১ বছর (Save 33%)</button>
        </div>
        <div class="plans-grid">${planCardsHtml}</div>
        <div class="card">
          <div class="card-header"><h2>আপনার সাবস্ক্রিপশন হিস্ট্রি</h2></div>
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>প্ল্যান</th>
                  <th>পরিমাণ</th>
                  <th>মেয়াদ</th>
                  <th>Invoice</th>
                  <th>স্ট্যাটাস</th>
                </tr>
              </thead>
              <tbody>${historyRows}</tbody>
            </table>
          </div>
        </div>
      `;

      document.querySelectorAll('[data-bg]').forEach((btn) => {
        btn.addEventListener('click', () => {
          appState.billingGroup = btn.dataset.bg;
          renderBilling();
        });
      });
      return;
    }

    // ADMIN PREMIUM PLAN MANAGER + MERCHANT SUBSCRIPTIONS
    const filteredPlans =
      appState.adminPlanGroup === 'all'
        ? plans
        : plans.filter((p) => p.billing_group === appState.adminPlanGroup);

    const planEditorsHtml = filteredPlans
      .map(
        (p) => `
          <form class="card card-pad plan-edit-form" data-code="${esc(p.code)}">
            <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px;">
              <div>
                <strong style="font-size: 16px;">${esc(p.icon || '🚀')} ${esc(p.bn_name)}</strong>
                <div class="mono" style="font-size: 11.5px; color: var(--ink-muted);">${esc(p.code)} • ${esc(p.billing_group)}</div>
              </div>
              <label style="display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; font-weight: 600; cursor: pointer;">
                <input type="checkbox" name="active" ${p.active ? 'checked' : ''} /> সক্রিয়
              </label>
            </div>

            <div class="field">
              <label>প্যাকেজের নাম</label>
              <input type="text" name="bn_name" class="input" value="${esc(p.bn_name)}" required />
            </div>
            <div class="field">
              <label>সাবটাইটেল (যেমন: 1 Brand · 1 Device)</label>
              <input type="text" name="subtitle" class="input" value="${esc(p.subtitle || '')}" />
            </div>
            <div class="two-col" style="gap: 10px;">
              <div class="field">
                <label>দাম (BDT ৳)</label>
                <input type="number" name="price" class="input mono" min="0" step="1" value="${Number(p.price)}" required />
              </div>
              <div class="field">
                <label>আগের দাম (Was ৳)</label>
                <input type="number" name="original_price" class="input mono" min="0" step="1" value="${Number(p.original_price || 0)}" />
              </div>
            </div>
            <div class="two-col" style="gap: 10px;">
              <div class="field">
                <label>মেয়াদ (দিন)</label>
                <input type="number" name="duration_days" class="input mono" min="1" value="${Number(p.duration_days)}" required />
              </div>
              <div class="field">
                <label>API Key লিমিট (0=∞)</label>
                <input type="number" name="max_api_keys" class="input mono" min="0" value="${Number(p.max_api_keys)}" />
              </div>
            </div>
            <div class="two-col" style="gap: 10px;">
              <div class="field">
                <label>ব্যাজ (যেমন: জনপ্রিয়)</label>
                <input type="text" name="badge" class="input" value="${esc(p.badge)}" />
              </div>
              <div class="field" style="justify-content: flex-end;">
                <label style="justify-content: flex-start; gap: 6px; cursor: pointer; margin-top: 22px;">
                  <input type="checkbox" name="is_popular" ${p.is_popular ? 'checked' : ''} /> Popular হাইলাইট
                </label>
              </div>
            </div>
            <div class="field">
              <label>ফিচার তালিকা (প্রতি লাইনে একটি)</label>
              <textarea name="features_text" class="textarea" style="min-height: 110px; font-size: 12.5px;">${esc((p.features || []).join('\n'))}</textarea>
            </div>
            <button type="submit" class="btn btn-primary btn-block">প্ল্যান সেভ করুন</button>
          </form>
        `
      )
      .join('');

    const merchantsRows =
      merchants.length === 0
        ? `<tr><td colspan="4" class="empty-state">এখনো কোনো মার্চেন্ট রেজিস্ট্রেশন করেনি।</td></tr>`
        : merchants
            .map((m) => {
              const ms = m.subscription || {};
              return `
                <tr>
                  <td>
                    <div style="font-weight: 700;">${esc(m.name)}</div>
                    <div style="font-size: 12px; color: var(--ink-muted);">${esc(m.email)}</div>
                  </td>
                  <td>
                    ${ms.active ? `<span class="badge badge-success">${esc(ms.plan_name)} (${ms.days_remaining} দিন বাকি)</span>` : `<span class="badge badge-neutral">কোনো প্ল্যান নেই</span>`}
                  </td>
                  <td class="mono" style="font-size: 12px;">${ms.expires_at ? esc(String(ms.expires_at).slice(0, 10)) : '—'}</td>
                  <td>
                    <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                      <button type="button" class="btn btn-outline btn-sm" onclick="grantMerchantPlan(${m.id}, 'monthly_gold')">+১ মাস Gold</button>
                      <button type="button" class="btn btn-outline btn-sm" onclick="grantMerchantPlan(${m.id}, 'half_gold')">+৬ মাস Gold</button>
                      <button type="button" class="btn btn-primary btn-sm" onclick="grantMerchantPlan(${m.id}, 'yearly_gold')">+১ বছর Gold</button>
                      ${ms.active ? `<button type="button" class="btn btn-danger btn-sm" onclick="grantMerchantPlan(${m.id}, 'revoke')">বাতিল</button>` : ''}
                    </div>
                  </td>
                </tr>
              `;
            })
            .join('');

    root.innerHTML = `
      <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; margin-bottom: 14px;">
        <div>
          <h2 style="margin: 0 0 4px; font-size: 16.5px;">প্যাকেজ প্রাইস ও ফিচার এডিটর (/plans.php)</h2>
          <p class="help-text" style="margin: 0;">১ মাস, ৬ মাস, ১ বছর ও ফ্রি ট্রায়ালের দাম বা ফিচার সেভ করলেই আপনার ওয়েবসাইটের প্যাকেজ পেজে সাথে সাথে আপডেট হবে।</p>
        </div>
        <a href="/plans.php" target="_blank" class="btn btn-outline btn-sm">প্যাকেজ পেজ দেখুন ↗</a>
      </div>

      <div class="chip-group" style="margin-bottom: 16px;">
        <button type="button" class="filter-chip ${appState.adminPlanGroup === 'monthly' ? 'active' : ''}" data-apg="monthly">১ মাস (Monthly)</button>
        <button type="button" class="filter-chip ${appState.adminPlanGroup === 'half_yearly' ? 'active' : ''}" data-apg="half_yearly">৬ মাস (6 Months)</button>
        <button type="button" class="filter-chip ${appState.adminPlanGroup === 'yearly' ? 'active' : ''}" data-apg="yearly">১ বছর (Yearly)</button>
        <button type="button" class="filter-chip ${appState.adminPlanGroup === 'trial' ? 'active' : ''}" data-apg="trial">ফ্রি ট্রায়াল</button>
        <button type="button" class="filter-chip ${appState.adminPlanGroup === 'all' ? 'active' : ''}" data-apg="all">সব প্যাকেজ</button>
      </div>

      <div class="plans-grid">${planEditorsHtml}</div>

      <div class="card" style="margin-bottom: 22px;">
        <div class="card-header">
          <h2>মার্চেন্ট সাবস্ক্রিপশন ম্যানেজমেন্ট</h2>
          <span class="badge badge-info">${merchants.length} মার্চেন্ট</span>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th>মার্চেন্ট</th>
                <th>বর্তমান প্রিমিয়াম স্ট্যাটাস</th>
                <th>মেয়াদ শেষ</th>
                <th>ম্যানুয়াল অ্যাক্টিভেট / এক্সটেন্ড</th>
              </tr>
            </thead>
            <tbody>${merchantsRows}</tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h2>সকল প্রিমিয়াম সাবস্ক্রিপশন হিস্ট্রি</h2></div>
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr>
                <th>মার্চেন্ট</th>
                <th>প্ল্যান</th>
                <th>পরিমাণ</th>
                <th>মেয়াদ</th>
                <th>Invoice</th>
                <th>স্ট্যাটাস</th>
              </tr>
            </thead>
            <tbody>${historyRows}</tbody>
          </table>
        </div>
      </div>
    `;

    document.querySelectorAll('[data-apg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        appState.adminPlanGroup = btn.dataset.apg;
        renderBilling();
      });
    });

    document.querySelectorAll('.plan-edit-form').forEach((form) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const code = form.dataset.code;
        const fd = new FormData(form);
        try {
          await api(`/api/dashboard/plans/${encodeURIComponent(code)}`, {
            method: 'PUT',
            body: JSON.stringify({
              bn_name: fd.get('bn_name'),
              name: fd.get('bn_name'),
              subtitle: fd.get('subtitle'),
              price: Number(fd.get('price')),
              original_price: Number(fd.get('original_price') || 0),
              duration_days: Number(fd.get('duration_days')),
              badge: fd.get('badge'),
              is_popular: form.querySelector('[name="is_popular"]').checked,
              max_api_keys: Number(fd.get('max_api_keys') || 0),
              features_text: fd.get('features_text'),
              active: form.querySelector('[name="active"]').checked,
            }),
          });
          toast(`${fd.get('bn_name')} সফলভাবে আপডেট হয়েছে!`, 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  } catch (err) {
    root.innerHTML = `<div class="card card-pad" style="color: var(--danger);">${esc(err.message)}</div>`;
  }
}

window.subscribeToPlan = async function (planCode, btnEl) {
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.innerHTML = '<span class="spinner"></span> প্রসেসিং...';
  }
  try {
    const res = await api('/api/dashboard/subscription/checkout', {
      method: 'POST',
      body: JSON.stringify({ plan_code: planCode }),
    });
    if (res.trial_activated) {
      toast(res.message || 'ফ্রি ট্রায়াল চালু হয়েছে!', 'success');
      window.location.href = res.payment_url;
      return;
    }
    window.location.href = res.payment_url;
  } catch (err) {
    toast(err.message, 'error');
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = 'Get Started Now →';
    }
  }
};

window.grantMerchantPlan = async function (userId, planCode) {
  try {
    const res = await api(`/api/dashboard/merchants/${userId}/plan`, {
      method: 'POST',
      body: JSON.stringify({ plan_code: planCode }),
    });
    toast(res.message || 'আপডেট হয়েছে', 'success');
    renderBilling();
  } catch (err) {
    toast(err.message, 'error');
  }
};

// =========================================================================
// TAB 8: SETTINGS
// =========================================================================
async function renderSettings() {
  const root = document.getElementById('pageContent');
  const isAdmin = appState.user.role === 'admin';

  let settingsHtml = '';
  if (isAdmin) {
    try {
      const data = await api('/api/dashboard/settings');
      const st = data.settings || {};
      settingsHtml = `
        <form class="card card-pad" id="gatewaySettingsForm">
          <h2 style="margin: 0 0 18px; font-size: 16px;">গেটওয়ে ব্র্যান্ডিং ও অটোমেশন সেটিংস</h2>
          <div class="two-col" style="gap: 14px;">
            <div class="field">
              <label>গেটওয়ে নাম</label>
              <input type="text" name="brand_name" class="input" value="${esc(st.brand_name || 'NiloyPay')}" required />
            </div>
            <div class="field">
              <label>Accent Color</label>
              <input type="color" name="accent_color" class="input" style="height: 42px; padding: 4px;" value="${esc(st.accent_color || '#4f46e5')}" />
            </div>
          </div>

          <div class="field">
            <label>ট্যাগলাইন</label>
            <input type="text" name="brand_tagline" class="input" value="${esc(st.brand_tagline || '')}" />
          </div>

          <div class="two-col" style="gap: 14px;">
            <div class="field">
              <label>সাপোর্ট WhatsApp নম্বর</label>
              <input type="text" name="support_whatsapp" class="input mono" value="${esc(st.support_whatsapp || '')}" />
            </div>
            <div class="field">
              <label>সাপোর্ট Telegram লিংক</label>
              <input type="url" name="support_telegram" class="input" value="${esc(st.support_telegram || '')}" placeholder="https://t.me/YourChannel" />
            </div>
          </div>

          <div class="field">
            <label>সাপোর্ট ইমেইল</label>
            <input type="email" name="support_email" class="input" value="${esc(st.support_email || '')}" />
          </div>

          <div class="field">
            <label>ভেরিফিকেশন মোড</label>
            <select name="verification_mode" class="select">
              <option value="sms_auto" ${st.verification_mode === 'sms_auto' ? 'selected' : ''}>Android SMS Auto-Verify (রেকমেন্ডেড — SMS মিললে অটো COMPLETED, নাহলে অ্যাডমিন রিভিউ)</option>
              <option value="manual" ${st.verification_mode === 'manual' ? 'selected' : ''}>Manual Admin Approval (সব পেমেন্ট অ্যাডমিন ম্যানুয়ালি অ্যাপ্রুভ করবে)</option>
              <option value="instant_auto" ${st.verification_mode === 'instant_auto' ? 'selected' : ''}>Instant Auto-Approve (শুধুমাত্র স্যান্ডবক্স / টেস্টিং মোড)</option>
            </select>
          </div>

          <div class="two-col" style="gap: 14px;">
            <div class="field">
              <label>ইনভয়েস মেয়াদ (মিনিট)</label>
              <input type="number" name="invoice_expiry_minutes" class="input mono" min="5" max="1440" value="${esc(st.invoice_expiry_minutes || '30')}" />
            </div>
            <div class="field">
              <label>টাকার পার্থক্য টলারেন্স (৳)</label>
              <input type="number" name="amount_tolerance" class="input mono" min="0" max="50" step="0.5" value="${esc(st.amount_tolerance || '1')}" />
            </div>
          </div>

          <div class="field">
            <label style="justify-content: flex-start; gap: 8px; cursor: pointer;">
              <input type="checkbox" name="allow_registration" ${st.allow_registration === '1' ? 'checked' : ''} /> নতুন মার্চেন্ট সাইন-আপ অনুমোদন করুন
            </label>
          </div>

          <div class="field">
            <label style="justify-content: flex-start; gap: 8px; cursor: pointer;">
              <input type="checkbox" name="require_active_plan" ${st.require_active_plan === '1' ? 'checked' : ''} /> মার্চেন্ট চেকআউট API-এর জন্য সক্রিয় প্রিমিয়াম প্ল্যান বাধ্যতামূলক করুন
            </label>
          </div>

          <button type="submit" class="btn btn-primary">সেটিংস সংরক্ষণ করুন</button>
        </form>
      `;
    } catch (err) {
      settingsHtml = `<div class="card card-pad" style="color: var(--danger);">${esc(err.message)}</div>`;
    }
  }

  root.innerHTML = `
    <div class="two-col" style="align-items: start;">
      ${settingsHtml}
      <form class="card card-pad" id="passwordForm">
        <h2 style="margin: 0 0 18px; font-size: 16px;">পাসওয়ার্ড পরিবর্তন করুন</h2>
        <div class="field">
          <label for="curPass">বর্তমান পাসওয়ার্ড</label>
          <input type="password" id="curPass" class="input" required />
        </div>
        <div class="field">
          <label for="newPass">নতুন পাসওয়ার্ড (কমপক্ষে ৬ অক্ষর)</label>
          <input type="password" id="newPass" class="input" minlength="6" required />
        </div>
        <button type="submit" class="btn btn-dark">পাসওয়ার্ড আপডেট করুন</button>
      </form>
    </div>
  `;

  const gForm = document.getElementById('gatewaySettingsForm');
  if (gForm) {
    gForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(gForm);
      try {
        await api('/api/dashboard/settings', {
          method: 'PUT',
          body: JSON.stringify({
            brand_name: fd.get('brand_name'),
            brand_tagline: fd.get('brand_tagline'),
            accent_color: fd.get('accent_color'),
            support_whatsapp: fd.get('support_whatsapp'),
            support_telegram: fd.get('support_telegram'),
            support_email: fd.get('support_email'),
            verification_mode: fd.get('verification_mode'),
            invoice_expiry_minutes: fd.get('invoice_expiry_minutes'),
            amount_tolerance: fd.get('amount_tolerance'),
            allow_registration: gForm.querySelector('[name="allow_registration"]').checked ? '1' : '0',
            require_active_plan: gForm.querySelector('[name="require_active_plan"]').checked ? '1' : '0',
          }),
        });
        toast('গেটওয়ে সেটিংস সংরক্ষিত হয়েছে!', 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  document.getElementById('passwordForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/auth/password', {
        method: 'POST',
        body: JSON.stringify({
          current_password: document.getElementById('curPass').value,
          new_password: document.getElementById('newPass').value,
        }),
      });
      e.target.reset();
      toast('পাসওয়ার্ড সফলভাবে পরিবর্তন হয়েছে', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

// =========================================================================
// BOOTSTRAP
// =========================================================================
async function bootstrap() {
  try {
    const cfg = await api('/api/public/config');
    if (cfg.brand_name) {
      ['authBrandName', 'dashBrandName'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.textContent = cfg.brand_name;
      });
      ['authBrandIcon', 'dashBrandIcon'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.textContent = cfg.brand_name.charAt(0).toUpperCase();
      });
      document.title = `Dashboard — ${cfg.brand_name}`;
    }
    if (cfg.accent_color) {
      document.documentElement.style.setProperty('--accent', cfg.accent_color);
    }
    if (!cfg.allow_registration) {
      document.getElementById('authTabs').style.display = 'none';
    }
  } catch {}

  try {
    const me = await api('/api/auth/me');
    if (me.user) {
      appState.user = me.user;
      enterDashboard();
      return;
    }
  } catch {}

  document.getElementById('authView').style.display = 'flex';
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('mode') === 'register') {
    const regTabBtn = document.querySelector('.auth-tab[data-mode="register"]');
    if (regTabBtn) regTabBtn.click();
  }
}

window.switchTab = switchTab;
window.copyText = copyText;
bootstrap();
