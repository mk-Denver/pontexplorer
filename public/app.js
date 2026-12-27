import { RelaySource, DEFAULT_RELAYS, listSwaps, npub, fmtEat } from './core.js';

const $ = (s) => document.querySelector(s);
const rowsEl = $('#swap-rows');
const statusEl = $('#status');
const detailEl = $('#detail-content');
const detailPane = $('#detail-pane');
const filterEl = $('#filter');
const sourceEl = $('#source-info');
const modePill = $('#mode-pill');
const relayBar = $('#relay-bar');
const relayHint = $('#relay-hint');
const relayChipsEl = $('#relay-chips');
const relayInput = $('#relay-input');
const relayAddBtn = $('#relay-add-btn');
const relayResetBtn = $('#relay-reset');
const fetchBtn = $('#fetch-relays');
const refreshBtn = $('#refresh');
const backBtn = $('#back-btn');
const statsBar = $('#stats-bar');
const emptyListEl = $('#empty-list');
const cardsEl = $('#swap-cards');
const stateFiltersEl = $('#state-filters');

let allSwaps = [];
let allResults = [];
let selectedId = null;
let currentRelays = [];
let defaultRelays = [...DEFAULT_RELAYS];
let backend = 'client';
let offlineMode = false;
let loading = false;
let quickFilter = 'all';
let lastInvalidCount = 0;
const detailCache = new Map();

function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function short(h, n = 8) { return h && h.length > n * 2 + 1 ? `${h.slice(0, n)}…${h.slice(-n)}` : (h || ''); }
function fmtTerms(s) {
  const t = s.terms;
  const arrow = s.direction === 'fiat_to_btc' ? '→' : '←';
  return `${t.fiat.amount} ${t.fiat.currency} ${arrow} ${t.bitcoin.amount} ${t.bitcoin.unit}`;
}

function stateBadges(s) {
  const out = [];
  const cls = s.terminal
    ? (s.state === 'settled' ? 'badge terminal-green' : 'badge terminal-red')
    : (s.disputed ? 'badge disputed' : (s.forks ? 'badge forked' : 'badge live'));
  out.push(`<span class="${cls}">${esc(s.state)}${s.disputed && !s.terminal ? ' ⚠' : ''}</span>`);
  if (s.terminal) out.push(`<span class="badge">terminal</span>`);
  if (s.disputed || s.hadDispute) out.push(`<span class="badge disputed">dispute</span>`);
  if (s.forks) out.push(`<span class="badge forked">fork</span>`);
  if (s.anomalies) out.push(`<span class="badge terminal-red">${s.anomalies} anom</span>`);
  return out.join(' ');
}

function copyBtn(value) {
  return `<button type="button" class="copy-btn" data-copy="${esc(value)}" title="copy">copy</button>`;
}

/* ── data: summary + detail (ported from server.ts) ── */

function summary(r) {
  const t = r.rootContent.terms;
  return {
    id: r.root.id,
    created_at: r.root.created_at,
    created_at_eat: fmtEat(r.root.created_at),
    state: r.state,
    terminal: r.terminal,
    disputed: r.disputed,
    hadDispute: Boolean(r.dispute),
    openDispute: Boolean(r.disputed && !r.dispute?.resolvedAt),
    forks: r.forks.length,
    anomalies: r.anomalies.length,
    accepted: r.acceptedCount,
    direction: t.direction,
    terms: {
      fiat: t.fiat,
      bitcoin: t.bitcoin,
      payment_channel: t.payment_channel,
    },
    proposer: npub(r.participants.proposer),
  };
}

function detail(r) {
  return {
    id: r.root.id,
    created_at: r.root.created_at,
    created_at_eat: fmtEat(r.root.created_at),
    state: r.state,
    preDisputeState: r.preDisputeState,
    terminal: r.terminal,
    disputed: r.disputed,
    direction: r.rootContent.terms.direction,
    profile: r.rootContent.profile,
    expires_at: r.rootContent.expires_at,
    expires_at_eat: fmtEat(r.rootContent.expires_at),
    terms: r.rootContent.terms,
    participants: {
      'swap/agent': npub(r.participants.agent),
      'swap/customer': npub(r.participants.customer),
      'core/escrow': npub(r.participants.escrow),
      'core/resolver': r.participants.resolver ? npub(r.participants.resolver) : null,
      proposer: npub(r.participants.proposer),
      accepter: npub(r.participants.accepter),
    },
    participantPubkeys: {
      'swap/agent': r.participants.agent,
      'swap/customer': r.participants.customer,
      'core/escrow': r.participants.escrow,
      'core/resolver': r.participants.resolver ?? null,
      proposer: r.participants.proposer,
      accepter: r.participants.accepter,
    },
    derived: r.derived,
    descriptor: r.descriptor
      ? {
          valid: r.descriptor.valid,
          issues: r.descriptor.issues,
          content: JSON.parse(r.descriptor.event.content),
          id: r.descriptor.event.id,
          created_at: r.descriptor.event.created_at,
          created_at_eat: fmtEat(r.descriptor.event.created_at),
          pubkey: r.descriptor.event.pubkey,
        }
      : null,
    canonical: r.canonical.map((a, i) => ({
      index: i + 1,
      action: a.action,
      signer: a.signer,
      signerNpub: npub(a.signer),
      created_at: a.created_at,
      created_at_eat: fmtEat(a.created_at),
      id: a.id,
      data: a.data ?? null,
    })),
    forks: r.forks.map((f) => ({
      atPrev: f.atPrev,
      actions: f.actions.map((e) => {
        const c = JSON.parse(e.content);
        return { id: e.id, action: c.action, signer: e.pubkey, signerNpub: npub(e.pubkey), created_at: e.created_at, created_at_eat: fmtEat(e.created_at) };
      }),
    })),
    anomalies: r.anomalies,
    dispute: r.dispute
      ? {
          openedAt: r.dispute.openedAt,
          openedAt_eat: fmtEat(r.dispute.openedAt),
          openedBy: r.dispute.openedBy,
          openedByNpub: npub(r.dispute.openedBy),
          class: r.dispute.class ?? null,
          openedActionId: r.dispute.openedActionId,
          resolvedAt: r.dispute.resolvedAt ?? null,
          resolvedAt_eat: r.dispute.resolvedAt ? fmtEat(r.dispute.resolvedAt) : null,
          resolvedBy: r.dispute.resolvedBy ?? null,
          resolvedByNpub: r.dispute.resolvedBy ? npub(r.dispute.resolvedBy) : null,
          resolvedActionId: r.dispute.resolvedActionId ?? null,
          effect: r.dispute.effect ?? null,
          policy: r.dispute.policy ?? null,
        }
      : null,
  };
}

/* ── stats ── */

function fmtNum(n) {
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(2) + 'K';
  return String(n);
}

function computeStats(swaps) {
  const stats = {
    total: 0, settled: 0, refunded: 0, disputed: 0, active: 0,
    anomalies: 0, forks: 0,
    fiatVolume: {},
    satVolume: 0,
    openDisputes: 0,
  };
  for (const s of swaps) {
    stats.total++;
    stats.anomalies += s.anomalies || 0;
    stats.forks += s.forks || 0;
    if (s.disputed || s.hadDispute) {
      stats.disputed++;
      if (s.openDispute) stats.openDisputes++;
    }
    if (s.state === 'settled') {
      stats.settled++;
      const cur = s.terms.fiat.currency;
      const amt = parseFloat(s.terms.fiat.amount) || 0;
      stats.fiatVolume[cur] = (stats.fiatVolume[cur] || 0) + amt;
      stats.satVolume += parseInt(s.terms.bitcoin.amount, 10) || 0;
    } else if (s.state === 'refunded') {
      stats.refunded++;
    }
    if (!s.terminal) stats.active++;
  }
  return stats;
}

function renderStats(stats) {
  statsBar.style.display = 'grid';
  $('#stat-total').textContent = stats ? stats.total : '—';
  $('#stat-settled').textContent = stats ? stats.settled : '—';
  $('#stat-refunded').textContent = stats ? stats.refunded : '—';
  $('#stat-disputed').textContent = stats ? `${stats.disputed}${stats.openDisputes ? ' (' + stats.openDisputes + ' open)' : ''}` : '—';
  $('#stat-active').textContent = stats ? stats.active : '—';
  if (!stats) {
    $('#stat-volume').textContent = '—';
    $('#stat-sats').textContent = '—';
  } else {
    const fiatParts = Object.entries(stats.fiatVolume).map(([cur, amt]) => `${fmtNum(amt)} ${cur}`);
    $('#stat-volume').textContent = fiatParts.length ? fiatParts.join(' · ') : '0';
    $('#stat-sats').textContent = stats.satVolume ? fmtNum(stats.satVolume) + ' sat' : '0';
  }
  $('#stat-anomalies').textContent = stats ? stats.anomalies : '—';
  $('#stat-forks').textContent = stats ? stats.forks : '—';
}

function renderRelayChips() {
  const defSet = new Set(defaultRelays);
  relayChipsEl.innerHTML = currentRelays.map((r) => {
    const isDef = defSet.has(r);
    return `<span class="relay-chip ${isDef ? 'default' : ''}">
      ${esc(r)}
      ${currentRelays.length > 1 ? `<button class="remove" data-relay="${esc(r)}" title="remove">×</button>` : ''}
    </span>`;
  }).join('');
  relayChipsEl.querySelectorAll('.remove').forEach((b) =>
    b.addEventListener('click', () => removeRelay(b.dataset.relay)),
  );
}

function loadStoredRelays() {
  const stored = localStorage.getItem('pontexplorer_relays');
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed) && parsed.length) return parsed;
    } catch {}
  }
  return [...defaultRelays];
}

function saveRelays() {
  localStorage.setItem('pontexplorer_relays', JSON.stringify(currentRelays));
}

async function pushRelaysToServer() {
  if (backend !== 'api' || offlineMode) return;
  try {
    await fetch('/api/relays', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ relays: currentRelays }),
    });
  } catch {}
}

function addRelay() {
  const val = relayInput.value.trim();
  if (!val) return;
  if (!/^wss?:\/\/.+/.test(val)) { relayInput.style.borderColor = 'var(--red)'; return; }
  relayInput.style.borderColor = '';
  if (currentRelays.includes(val)) { relayInput.value = ''; return; }
  currentRelays.push(val);
  saveRelays();
  renderRelayChips();
  relayInput.value = '';
  pushRelaysToServer();
  updateSourceInfo();
}

function removeRelay(r) {
  if (currentRelays.length <= 1) return;
  currentRelays = currentRelays.filter((x) => x !== r);
  saveRelays();
  renderRelayChips();
  pushRelaysToServer();
  updateSourceInfo();
}

function resetRelays() {
  currentRelays = [...defaultRelays];
  localStorage.removeItem('pontexplorer_relays');
  renderRelayChips();
  pushRelaysToServer();
  updateSourceInfo();
}

relayAddBtn.addEventListener('click', addRelay);
relayInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') addRelay(); });
relayResetBtn.addEventListener('click', resetRelays);

/* ── backend detection ── */

async function detectBackend() {
  try {
    const res = await fetch('/api/health', { cache: 'no-store' });
    if (!res.ok) throw new Error('no api');
    const health = await res.json();
    if (!health?.ok) throw new Error('no api');
    backend = 'api';
    offlineMode = health.source === 'offline';
    defaultRelays = Array.isArray(health.defaultRelays) && health.defaultRelays.length
      ? health.defaultRelays
      : [...DEFAULT_RELAYS];
    currentRelays = Array.isArray(health.relays) && health.relays.length
      ? health.relays
      : loadStoredRelays();
    if (offlineMode) {
      modePill.textContent = 'offline fixtures';
      modePill.className = 'mode-pill offline';
      relayBar.classList.add('offline');
      relayHint.textContent = 'Offline mode is reading a local event file. Relay controls are unused.';
      fetchBtn.textContent = 'Reload fixtures';
    } else {
      modePill.textContent = 'local server';
      modePill.className = 'mode-pill';
      relayHint.textContent = 'The local HTTP server fetches these relays and reconstructs swap state.';
    }
  } catch {
    backend = 'client';
    offlineMode = false;
    defaultRelays = [...DEFAULT_RELAYS];
    currentRelays = loadStoredRelays();
    modePill.textContent = 'browser relays';
    modePill.className = 'mode-pill client';
    relayHint.textContent = 'This static build reconstructs swaps in the browser from the relays below.';
  }
  renderRelayChips();
  updateSourceInfo();
}

/* ── swap list ── */

function setLoading(on) {
  loading = on;
  fetchBtn.disabled = on;
  refreshBtn.disabled = on;
}

async function loadList() {
  if (loading) return;
  setLoading(true);
  statusEl.textContent = backend === 'api'
    ? (offlineMode ? 'loading offline fixtures…' : 'fetching swaps from server…')
    : 'fetching swaps from relays…';
  try {
    if (backend === 'api') {
      const res = await fetch('/api/swaps', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'failed to load swaps');
      allSwaps = data.swaps || [];
      allResults = [];
      detailCache.clear();
      lastInvalidCount = (data.invalidRoots || []).length;
      statusEl.textContent = `${allSwaps.length} swap(s)${lastInvalidCount ? ` · ${lastInvalidCount} invalid root(s)` : ''}`;
    } else {
      const source = new RelaySource(currentRelays);
      try {
        const results = await listSwaps(source);
        allResults = results;
        allSwaps = results.filter((r) => r.reconstruction).map((r) => summary(r.reconstruction));
        detailCache.clear();
        lastInvalidCount = results.filter((r) => !r.reconstruction).length;
        statusEl.textContent = `${allSwaps.length} swap(s)${lastInvalidCount ? ` · ${lastInvalidCount} invalid root(s)` : ''}`;
      } finally {
        await source.close?.();
      }
    }
    renderStats(computeStats(allSwaps));
    renderRows();
    if (selectedId) select(selectedId);
  } catch (e) {
    statusEl.textContent = 'error: ' + e.message;
  } finally {
    setLoading(false);
  }
}

function matchesQuickFilter(s) {
  if (quickFilter === 'all') return true;
  if (quickFilter === 'settled') return s.state === 'settled';
  if (quickFilter === 'refunded') return s.state === 'refunded';
  if (quickFilter === 'disputed') return !!(s.disputed || s.hadDispute);
  if (quickFilter === 'active') return !s.terminal;
  if (quickFilter === 'anomalies') return (s.anomalies || 0) > 0;
  if (quickFilter === 'forks') return (s.forks || 0) > 0;
  return true;
}

function flagHtml(s) {
  const flags = [];
  if (s.anomalies) flags.push(`<span class="flag anom">${s.anomalies} anom</span>`);
  if (s.forks) flags.push(`<span class="flag fork">${s.forks} fork</span>`);
  if (!flags.length) flags.push(`<span class="flag ok">clean</span>`);
  return flags.join('');
}

function filteredSwaps() {
  const f = filterEl.value.trim().toLowerCase();
  return allSwaps.filter((s) => {
    if (!matchesQuickFilter(s)) return false;
    if (!f) return true;
    const hay = [
      s.state, s.id, s.proposer, s.terms.fiat.currency, s.terms.bitcoin.unit,
      s.direction, s.terms.payment_channel, s.created_at_eat,
    ].join(' ').toLowerCase();
    return hay.includes(f);
  });
}

function renderRows() {
  const rows = filteredSwaps();
  emptyListEl.hidden = rows.length > 0 || allSwaps.length === 0;
  if (allSwaps.length) {
    const filtering = quickFilter !== 'all' || filterEl.value.trim();
    const invalid = lastInvalidCount ? ` · ${lastInvalidCount} invalid root(s)` : '';
    statusEl.textContent = filtering
      ? `showing ${rows.length} of ${allSwaps.length} swap(s)${invalid}`
      : `${allSwaps.length} swap(s)${invalid}`;
  }
  rowsEl.innerHTML = rows.map((s) => `
    <tr data-id="${esc(s.id)}" class="${s.id === selectedId ? 'selected' : ''}">
      <td>${stateBadges(s)}</td>
      <td>
        <div class="terms-cell">${esc(fmtTerms(s))}</div>
        <span class="dir-cell">${esc(s.direction)} · ${esc(s.terms.payment_channel)}</span>
      </td>
      <td class="num">${s.accepted}</td>
      <td class="num"><div class="flag-stack">${flagHtml(s)}</div></td>
      <td class="eat">${esc(s.created_at_eat || '')}</td>
      <td class="root-id">${esc(short(s.id, 6))}</td>
    </tr>`).join('');
  cardsEl.innerHTML = rows.map((s) => `
    <article class="swap-card ${s.id === selectedId ? 'selected' : ''}" data-id="${esc(s.id)}">
      <div class="card-top"><div class="state-row">${stateBadges(s)}</div></div>
      <div class="terms-cell">${esc(fmtTerms(s))}</div>
      <div class="dir-cell">${esc(s.direction)} · ${esc(s.terms.payment_channel)}</div>
      <div class="card-bottom">
        <span class="eat">${esc(s.created_at_eat || '')}</span>
        <span class="root-id">${esc(short(s.id, 6))}</span>
      </div>
    </article>`).join('');
  rowsEl.querySelectorAll('tr').forEach((tr) => tr.addEventListener('click', () => select(tr.dataset.id)));
  cardsEl.querySelectorAll('.swap-card').forEach((card) => card.addEventListener('click', () => select(card.dataset.id)));
}

/* ── swap detail ── */

async function select(id) {
  selectedId = id;
  renderRows();
  detailPane.classList.add('mobile-open');
  try {
    const d = await loadDetail(id);
    if (!d) {
      detailEl.innerHTML = `<div class="placeholder"><strong>Not found</strong><p>${esc(short(id, 8))}</p></div>`;
      return;
    }
    if (d.invalid) {
      detailEl.innerHTML = `<div class="placeholder"><strong>Invalid root</strong><p>${esc(d.issues.join('; '))}</p></div>`;
      return;
    }
    renderDetail(d);
  } catch (e) {
    detailEl.innerHTML = `<div class="placeholder"><strong>Could not load swap</strong><p>${esc(e.message)}</p></div>`;
  }
}

async function loadDetail(id) {
  if (detailCache.has(id)) return detailCache.get(id);
  if (backend === 'api') {
    const res = await fetch('/api/swaps/' + encodeURIComponent(id), { cache: 'no-store' });
    const data = await res.json();
    if (res.status === 404) return null;
    if (res.status === 422) return { invalid: true, issues: data.issues || [] };
    if (!res.ok) throw new Error(data.error || 'failed to load swap');
    detailCache.set(id, data);
    return data;
  }
  const found = allResults.find((r) => r.rootEvent.id === id || r.rootEvent.id.startsWith(id));
  if (!found) return null;
  if (!found.reconstruction) return { invalid: true, issues: found.rootIssues || [] };
  const d = detail(found.reconstruction);
  detailCache.set(id, d);
  return d;
}

function closeDetail() {
  detailPane.classList.remove('mobile-open');
  selectedId = null;
  renderRows();
}

function kv(k, v, cls) {
  return `<div class="kv"><div class="k">${esc(k)}</div><div class="v ${cls || ''}">${v}</div></div>`;
}

function renderDetail(d) {
  const t = d.terms;
  const direction = d.direction || t.direction;
  const parts = [];
  parts.push(`<div class="detail-body">`);
  parts.push(`<div class="detail-hero">
    <div class="state-row">${stateBadges({
      state: d.state,
      terminal: d.terminal,
      disputed: d.disputed,
      hadDispute: Boolean(d.dispute),
      forks: d.forks?.length || 0,
      anomalies: d.anomalies?.length || 0,
    })}</div>
    <div class="terms-lg">${esc(t.fiat.amount)} ${esc(t.fiat.currency)} ${direction === 'fiat_to_btc' ? '→' : '←'} ${esc(t.bitcoin.amount)} ${esc(t.bitcoin.unit)}</div>
    <div class="hero-meta">root ${esc(d.id)} ${copyBtn(d.id)}</div>
    <div class="hero-meta">created ${esc(d.created_at_eat)} · expires ${esc(d.expires_at_eat)}</div>
  </div>`);

  if (d.forks?.length) {
    parts.push(`<div class="callout fork"><h3>Fork detected — economic action frozen</h3><p>Two otherwise-valid actions share a predecessor. PIP-02 does not pick a winner by relay order, timestamp, or event id.</p></div>`);
  }
  if (d.dispute) {
    const resolved = d.dispute.resolvedBy ? `Resolved with effect ${esc(d.dispute.effect)}.` : 'Still open; ordinary progress is frozen.';
    parts.push(`<div class="callout dispute"><h3>Dispute · ${esc(d.dispute.class || 'unclassified')}</h3><p>Opened ${esc(d.dispute.openedAt_eat)}. ${resolved}</p></div>`);
  }
  if (d.anomalies?.length) {
    parts.push(`<div class="callout anomaly"><h3>${d.anomalies.length} anomal${d.anomalies.length === 1 ? 'y' : 'ies'} / rejected action${d.anomalies.length === 1 ? '' : 's'}</h3><p>Rejected events did not change derived state. Review the list below for the exact invariant that failed.</p></div>`);
  }

  parts.push(`<section class="section"><h2>Terms summary</h2>
    <div class="term-grid">
      <div class="mini-card"><div class="k">Direction</div><div class="v">${esc(direction)}</div></div>
      <div class="mini-card"><div class="k">Payment channel</div><div class="v">${esc(t.payment_channel)}</div></div>
      <div class="mini-card"><div class="k">Fiat</div><div class="v">${esc(t.fiat.amount)} ${esc(t.fiat.currency)}</div></div>
      <div class="mini-card"><div class="k">Bitcoin</div><div class="v">${esc(t.bitcoin.amount)} ${esc(t.bitcoin.unit)} · ${esc(t.bitcoin.network)}</div></div>
      <div class="mini-card"><div class="k">Fiat pay by</div><div class="v">${esc(fmtEat(t.deadlines.fiat_pay_by))}</div></div>
      <div class="mini-card"><div class="k">Fiat confirm by</div><div class="v">${esc(fmtEat(t.deadlines.fiat_confirm_by))}</div></div>
      <div class="mini-card"><div class="k">Profile</div><div class="v">${esc(d.profile)}</div></div>
      <div class="mini-card"><div class="k">Expires (EAT)</div><div class="v">${esc(d.expires_at_eat)}</div></div>
    </div>
  </section>`);

  parts.push(`<section class="section"><h2>Canonical action chain (${d.canonical.length})</h2>`);
  if (!d.canonical.length) parts.push(`<div class="empty">no accepted actions</div>`);
  parts.push(`<ul class="timeline">`);
  for (const a of d.canonical) {
    const term = ['core/settle', 'core/refund', 'core/cancel', 'core/expire', 'core/decline'].includes(a.action);
    const disp = a.action === 'core/open_dispute' || a.action === 'core/resolve_dispute';
    parts.push(`<li class="${term ? 'terminal-step' : ''}${disp ? ' dispute-step' : ''}">
      <span class="dot"></span>
      <div class="step">
        <div class="act"><span class="idx">${String(a.index).padStart(2, '0')}</span>${esc(a.action)}</div>
        <div class="meta">${esc(a.created_at_eat)} · ${esc(a.signerNpub)} · ${esc(short(a.id, 6))} ${copyBtn(a.id)}</div>
        ${a.data ? `<div class="data">${esc(JSON.stringify(a.data))}</div>` : ''}
      </div>
    </li>`);
  }
  parts.push(`</ul></section>`);

  parts.push(`<section class="section"><h2>Participants</h2><div class="role-grid">`);
  for (const [role, npub2] of Object.entries(d.participants)) {
    const pk = d.participantPubkeys?.[role];
    parts.push(`<div class="mini-card"><div class="k">${esc(role)}</div><div class="v">${esc(npub2 || '—')}${pk ? `<br>${esc(short(pk))} ${copyBtn(pk)}` : ''}</div></div>`);
  }
  parts.push(`</div></section>`);

  parts.push(`<section class="section"><h2>Direction-derived roles</h2><div class="role-grid">
    <div class="mini-card"><div class="k">Fiat sender</div><div class="v">${esc(d.derived.fiatSender)}</div></div>
    <div class="mini-card"><div class="k">Fiat receiver</div><div class="v">${esc(d.derived.fiatReceiver)}</div></div>
    <div class="mini-card"><div class="k">Bitcoin provider</div><div class="v">${esc(d.derived.bitcoinProvider)}</div></div>
    <div class="mini-card"><div class="k">Bitcoin recipient</div><div class="v">${esc(d.derived.bitcoinRecipient)}</div></div>
  </div></section>`);

  parts.push(`<section class="section"><h2>PIP-01 escrow descriptor</h2>`);
  if (d.descriptor) {
    parts.push(kv('valid', d.descriptor.valid ? 'yes ✓' : 'no ✗', d.descriptor.valid ? 'desc-ok' : 'desc-bad'));
    parts.push(kv('descriptor id', `${esc(d.descriptor.id)} ${copyBtn(d.descriptor.id)}`));
    parts.push(kv('created (EAT)', esc(d.descriptor.created_at_eat)));
    parts.push(kv('escrow_type', esc(d.descriptor.content.escrow_type)));
    parts.push(kv('networks', esc((d.descriptor.content.networks || []).join(', '))));
    parts.push(kv('expires_at', `${esc(d.descriptor.content.expires_at)} (${esc(fmtEat(d.descriptor.content.expires_at))})`));
    if (d.descriptor.issues?.length) parts.push(`<div class="anomaly-item">${d.descriptor.issues.map(esc).join('<br>')}</div>`);
  } else {
    parts.push(`<div class="empty">not found</div>`);
  }
  parts.push(`</section>`);

  if (d.dispute) {
    parts.push(`<section class="section"><h2>Dispute</h2>`);
    parts.push(kv('opened by', `${esc(d.dispute.openedByNpub)} · ${esc(short(d.dispute.openedBy))}`));
    parts.push(kv('opened (EAT)', esc(d.dispute.openedAt_eat)));
    parts.push(kv('class', esc(d.dispute.class ?? '(none)')));
    if (d.dispute.resolvedBy) {
      parts.push(kv('resolved by', `${esc(d.dispute.resolvedByNpub)} · ${esc(short(d.dispute.resolvedBy))}`));
      parts.push(kv('resolved (EAT)', esc(d.dispute.resolvedAt_eat)));
      parts.push(kv('effect', esc(d.dispute.effect)));
      parts.push(kv('policy', esc(d.dispute.policy)));
    }
    parts.push(`</section>`);
  }

  if (d.forks?.length) {
    parts.push(`<section class="section"><h2>Forks (${d.forks.length})</h2>`);
    for (const f of d.forks) {
      parts.push(`<div class="fork-item"><div>at predecessor ${esc(short(f.atPrev, 10))} ${copyBtn(f.atPrev)}</div>`);
      for (const b of f.actions) parts.push(`<div class="branch">↳ ${esc(b.action)} by ${esc(short(b.signer))} · ${esc(b.created_at_eat)} · ${esc(short(b.id, 6))}</div>`);
      parts.push(`</div>`);
    }
    parts.push(`</section>`);
  }

  parts.push(`<section class="section"><h2>Anomalies</h2>`);
  if (d.anomalies?.length) {
    for (const a of d.anomalies) parts.push(`<div class="anomaly-item">[${esc(a.kind)}] ${esc(a.message)}${a.eventId ? ' · ' + esc(short(a.eventId, 6)) : ''}</div>`);
  } else {
    parts.push(`<div class="empty">none detected</div>`);
  }
  parts.push(`</section>`);

  parts.push(`</div>`);
  detailEl.innerHTML = parts.join('\n');
  detailEl.querySelectorAll('.copy-btn').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(btn.dataset.copy);
        btn.textContent = 'copied';
        setTimeout(() => { btn.textContent = 'copy'; }, 900);
      } catch {
        btn.textContent = 'failed';
      }
    });
  });
}

function updateSourceInfo() {
  if (offlineMode) {
    sourceEl.textContent = 'source: local offline event file';
    return;
  }
  sourceEl.textContent = currentRelays.length + ' relay(s): ' + currentRelays.join(', ');
}

filterEl.addEventListener('input', renderRows);
stateFiltersEl.addEventListener('click', (e) => {
  const btn = e.target.closest('.chip-filter');
  if (!btn) return;
  quickFilter = btn.dataset.filter;
  stateFiltersEl.querySelectorAll('.chip-filter').forEach((b) => b.classList.toggle('active', b === btn));
  renderRows();
});
refreshBtn.addEventListener('click', loadList);
fetchBtn.addEventListener('click', loadList);
backBtn.addEventListener('click', closeDetail);
document.addEventListener('keydown', (e) => {
  if (e.key === 'r' && e.ctrlKey) { e.preventDefault(); loadList(); }
  if (e.key === 'Escape') closeDetail();
});

/* ── init ── */
renderStats(null);
detectBackend().then(() => {
  if (backend === 'api') {
    loadList();
  } else {
    statusEl.textContent = 'Click "Fetch from relays" to load swaps from ' + currentRelays.length + ' relay(s).';
  }
});
