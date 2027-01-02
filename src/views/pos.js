import { OUTLETS, PAY_METHODS } from '../data/constants.js';
import { aggregatePosToSale, calcPosOrder, canAccessSection, findPosConflicts, getOpenPosOrders, nextOrderNo } from '../lib/pos.js';
import { esc, money, num, packs, safePpk, today, uid } from '../lib/utils.js';

export function getPosDraft() {
  if (!S.pos) {
    let saved = null;
    try { saved = JSON.parse(lsGet('cpfs-pos-cart', 'null')); } catch (e) {}
    const defOut = defaultOutlet();
    const tdy = today();
    S.pos = saved && typeof saved === 'object'
      ? { sub: 'sell', cat: 'all', q: '', outlet: defOut, date: tdy, lines: {}, drinks: {}, discount: '', payMethod: 'cash', paid: '', customer: '', note: '', cartOpen: false, ...saved }
      : { sub: 'sell', cat: 'all', q: '', outlet: defOut, date: tdy, lines: {}, drinks: {}, discount: '', payMethod: 'cash', paid: '', customer: '', note: '', cartOpen: false };
    const hasCart = Object.keys(S.pos.lines || {}).length > 0 || Object.keys(S.pos.drinks || {}).length > 0;
    if (!hasCart && S.pos.date !== tdy) {
      S.pos.date = tdy;
      savePosDraft();
    }
    if (!allowedOutletList().includes(S.pos.outlet)) S.pos.outlet = defOut;
  }
  return S.pos;
}

function savePosDraft() {
  if (!S.pos) return;
  const { cartOpen: _c, ...rest } = S.pos;
  lsSet('cpfs-pos-cart', JSON.stringify(rest));
}

function clearPosCart() {
  const d = getPosDraft();
  d.lines = {};
  d.drinks = {};
  d.discount = '';
  d.paid = '';
  d.customer = '';
  d.note = '';
  d.payMethod = 'cash';
  d.cartOpen = false;
  savePosDraft();
}

function liveStockForPos(outlet) {
  if (S.role === 'staff' && S.st && S.st.sb) {
    const map = sbStaffStockMap(outlet);
    return { cp: map, dr: map, hasBase: Object.keys(map).length > 0 };
  }
  if (S.role === 'staff' && !S.data.sales.length && S.st && S.st.stock && S.st.stock.s) {
    const base = { ...(S.st.stock.s || {}) };
    for (const o of (S.data.pos || []).filter(x => x && x.status !== 'void' && (x.outlet || OUTLETS[0]) === outlet)) {
      for (const [id, l] of Object.entries(o.lines || {})) {
        const p = prod(id);
        if (p && id in base) base[id] -= num(l.pk) * safePpk(l.ppk || p.ppk) + num(l.pc);
      }
      for (const [id, d] of Object.entries(o.drinks || {})) {
        if (id in base) base[id] -= num(d.q);
      }
    }
    return { cp: base, dr: base, hasBase: true };
  }
  const cpMap = {};
  const drMap = {};
  for (const o of Object.values(stockOf(null, null, outlet))) cpMap[o.p.id] = o.stock;
  for (const o of Object.values(stockOfDrinks(null, null, outlet))) drMap[o.d.id] = o.stock;
  return { cp: cpMap, dr: drMap, hasBase: true };
}

function receiptText(order) {
  const c = calcPosOrder(order, S.data.products, S.data.drinks);
  const pm = (PAY_METHODS.find(x => x.k === order.payMethod) || { name: order.payMethod }).name;
  const lines = [
    'CP Five Star · Beach Cafe',
    `${order.outlet || OUTLETS[0]} · Order ${order.num}`,
    `Date: ${order.date} ${new Date(order.at || Date.now()).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`,
    `Cashier: ${order.staff || 'POS'}`,
    ...(order.customer ? [`Customer: ${order.customer}`] : []),
    '------------------------'
  ];
  for (const [id, l] of Object.entries(order.lines || {})) {
    const p = prod(id);
    const nm = p ? p.name : id;
    if (num(l.pk)) lines.push(`${nm} (${num(l.pk)} pk)  ${money(num(l.pk) * num(l.spk))}`);
    if (num(l.pc)) lines.push(`${nm} (${num(l.pc)} pc)  ${money(num(l.pc) * num(l.spc))}`);
  }
  for (const [id, d] of Object.entries(order.drinks || {})) {
    const m = drk(id);
    lines.push(`${m ? m.name : id} x${num(d.q)}  ${money(num(d.amt))}`);
  }
  lines.push('------------------------');
  if (c.discount > 0) lines.push(`Subtotal: ${money(c.subtotal)}`, `Discount: -${money(c.discount)}`);
  lines.push(`TOTAL: ${money(c.total)}`, `Payment: ${pm}`);
  if (order.payMethod === 'cash') lines.push(`Paid: ${money(c.paid)} | Change: ${money(c.change)}`);
  lines.push('Thank you! Visit again.');
  return lines.join('\n');
}

function showReceiptModal(order) {
  let el = $('#receiptModal');
  if (el) el.remove();
  const c = calcPosOrder(order, S.data.products, S.data.drinks);
  const pm = (PAY_METHODS.find(x => x.k === order.payMethod) || { name: order.payMethod }).name;
  const rows = [];
  for (const [id, l] of Object.entries(order.lines || {})) {
    const p = prod(id);
    const nm = p ? p.name : id;
    if (num(l.pk)) rows.push(`<div class="rl"><span>${esc(nm)} (${num(l.pk)} pk)</span><span>${money(num(l.pk) * num(l.spk))}</span></div>`);
    if (num(l.pc)) rows.push(`<div class="rl"><span>${esc(nm)} (${num(l.pc)} pc)</span><span>${money(num(l.pc) * num(l.spc))}</span></div>`);
  }
  for (const [id, d] of Object.entries(order.drinks || {})) {
    const m = drk(id);
    rows.push(`<div class="rl"><span>${esc(m ? m.name : id)} ×${num(d.q)}</span><span>${money(num(d.amt))}</span></div>`);
  }
  el = document.createElement('div');
  el.id = 'receiptModal';
  el.className = 'modal-wrap';
  el.innerHTML = `<div class="modal-card">
    <div class="receipt">
      <h3>CP Five Star</h3>
      <div class="rc">Beach Café Franchise · Kolatoli</div>
      <div class="rc">${esc(order.outlet || OUTLETS[0])}</div>
      <hr>
      <div class="rl"><span>Order: <b>${esc(order.num)}</b></span><span>${esc(order.date)}</span></div>
      <div class="rl"><span>Cashier: ${esc(order.staff || 'POS')}</span><span>${new Date(order.at || Date.now()).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span></div>
      ${order.customer ? `<div>Customer: ${esc(order.customer)}</div>` : ''}
      <hr>
      ${rows.join('')}
      <hr>
      ${c.discount > 0 ? `<div class="rl"><span>Subtotal</span><span>${money(c.subtotal)}</span></div><div class="rl"><span>Discount</span><span>−${money(c.discount)}</span></div>` : ''}
      <div class="rl rt"><span>TOTAL</span><span>${money(c.total)}</span></div>
      <div class="rl"><span>Paid (${esc(pm)})</span><span>${money(c.paid)}</span></div>
      ${order.payMethod === 'cash' ? `<div class="rl"><span>Change</span><span>${money(c.change)}</span></div>` : ''}
      ${order.note ? `<hr><div>Note: ${esc(order.note)}</div>` : ''}
      <hr>
      <div class="rc">Thank you for your visit!</div>
      ${order.status === 'void' ? '<div class="rc" style="color:#c23b3b;font-weight:700;margin-top:4px">*** VOIDED ***</div>' : ''}
    </div>
    <div class="row no-print" style="margin-top:12px">
      <button type="button" class="btn sm" data-rm="print">Print</button>
      <button type="button" class="btn sm" data-rm="copy">Copy</button>
      <a class="btn sm" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(receiptText(order))}">WhatsApp</a>
      <span class="sp"></span>
      <button type="button" class="btn sm pri" data-rm="close">Done</button>
    </div>
  </div>`;
  document.body.appendChild(el);
  el.addEventListener('click', async e => {
    if (e.target === el) { el.remove(); return; }
    const b = e.target.closest('[data-rm]');
    if (!b) return;
    if (b.dataset.rm === 'close') el.remove();
    if (b.dataset.rm === 'print') window.print();
    if (b.dataset.rm === 'copy') {
      try { await navigator.clipboard.writeText(receiptText(order)); toast('Receipt copied'); }
      catch (err) { toast('Copy failed'); }
    }
  });
}

function showPosConflictModal(date, outlet, openOrders, existingSale, onDone) {
  let el = $('#receiptModal');
  if (el) el.remove();
  const posSum = openOrders.reduce((a, o) => a + calcPosOrder(o, S.data.products, S.data.drinks).total, 0);
  const manSum = calcSale(existingSale).sales;
  el = document.createElement('div');
  el.id = 'receiptModal';
  el.className = 'modal-wrap';
  el.innerHTML = `<div class="modal-card">
    <h2 style="margin-bottom:6px">Sales report already exists</h2>
    <p class="small muted" style="margin:0 0 12px">${esc(outlet)} on <b>${esc(date)}</b> already has a Daily Sales Report (${money(manSum)}), plus <b>${openOrders.length} open POS orders</b> (${money(posSum)}). Choose how to combine them without double-counting:</p>
    <div class="grid" style="gap:8px">
      <button type="button" class="btn pri" data-cf="replace">Replace report items with POS totals (keep expenses &amp; cash count)</button>
      <button type="button" class="btn" data-cf="merge">Merge POS orders on top of the existing report</button>
      <button type="button" class="btn" data-cf="cancel">Cancel</button>
    </div>
  </div>`;
  document.body.appendChild(el);
  el.addEventListener('click', async e => {
    if (e.target === el) { el.remove(); return; }
    const b = e.target.closest('[data-cf]');
    if (!b) return;
    const act = b.dataset.cf;
    el.remove();
    if (act === 'cancel') return;
    await onDone(act === 'merge');
  });
}

export async function closePosForDay(date, outlet, forceMode) {
  const open = getOpenPosOrders(S.data.pos || [], S.data.sales || [], date, outlet);
  if (!open.length) { toast('No open POS orders to close for ' + outlet + ' on ' + date); return; }
  const existing = (S.data.sales || []).find(s => s.date === date && (s.outlet || OUTLETS[0]) === outlet);
  const doPost = async merge => {
    const saleObj = aggregatePosToSale(open, {
      date,
      outlet,
      products: S.data.products,
      drinks: S.data.drinks,
      existingSale: existing,
      merge,
      staff: S.who || 'POS'
    });
    await Store.save('sales', saleObj);
    for (const o of open) {
      await Store.save('pos', { ...o, settledSaleId: saleObj.id });
    }
    toast(`Posted ${open.length} POS orders to Daily Sales (${money(calcSale(saleObj).sales)})`);
    render();
  };
  if (existing && !forceMode) {
    showPosConflictModal(date, outlet, open, existing, doPost);
  } else {
    await doPost(forceMode === 'merge');
  }
}

export function vPos(v) {
  const d = getPosDraft();
  const outlets = allowedOutletList();
  if (!outlets.includes(d.outlet)) d.outlet = outlets[0] || OUTLETS[0];
  const sortById=a=>[...(a||[])].sort((x,y)=>String(x.id||'').localeCompare(String(y.id||'')));
  const ps = sortById(S.data.products.filter(p => p.active !== false));
  const ds = sortById(S.data.drinks.filter(x => x.active !== false));
  const st = liveStockForPos(d.outlet);
  const allPos = (S.data.pos || []).filter(o => o && o.date === d.date && (o.outlet || OUTLETS[0]) === d.outlet);
  const openToday = getOpenPosOrders(S.data.pos || [], S.data.sales || [], d.date, d.outlet);
  const conflicts = findPosConflicts(S.data.sales || [], S.data.pos || []).filter(c => c.date === d.date && c.outlet === d.outlet);
  const dayTotal = allPos.filter(o => o.status !== 'void').reduce((a, o) => a + calcPosOrder(o, S.data.products, S.data.drinks).total, 0);
  const dayCash = allPos.filter(o => o.status !== 'void' && (o.payMethod || 'cash') === 'cash').reduce((a, o) => a + calcPosOrder(o, S.data.products, S.data.drinks).total, 0);
  const dayDig = dayTotal - dayCash;
  const orderCalc = calcPosOrder({ lines: d.lines, drinks: d.drinks, discount: d.discount, payMethod: d.payMethod, paid: d.paid }, S.data.products, S.data.drinks);
  const offlineNote = (!navigator.onLine || (S.syncQueue && S.syncQueue.length > 0))
    ? `<div class="draft-bar" style="margin-bottom:10px"><span>${navigator.onLine ? `${S.syncQueue.length} offline item(s) waiting to sync.` : 'Offline mode: POS orders save locally and auto-sync when online.'}</span>${navigator.onLine && S.syncQueue.length ? '<span class="sp"></span><button type="button" class="btn sm pri" data-act="syncNow">Sync now</button>' : ''}</div>`
    : '';
  const conflictNote = conflicts.length && S.role === 'admin'
    ? `<div class="draft-bar" style="border-color:var(--bad);background:var(--bad-soft)"><span><b>Both Manual Sales &amp; open POS exist</b> for ${esc(d.outlet)} (${d.date}). Close POS to avoid mismatch.</span><span class="sp"></span><button type="button" class="btn sm pri" data-act="posCloseDay">Resolve &amp; Close</button></div>`
    : '';

  const q = (d.q || '').trim().toLowerCase();
  const cpFiltered = (d.cat === 'all' || d.cat === 'cp') ? ps.filter(p => !q || p.name.toLowerCase().includes(q)) : [];
  const drFiltered = (d.cat === 'all' || d.cat === 'drink') ? ds.filter(x => !q || x.name.toLowerCase().includes(q)) : [];

  const cartRows = [];
  for (const [id, l] of Object.entries(d.lines)) {
    const p = prod(id);
    if (!p) continue;
    if (num(l.pc) > 0) cartRows.push({ type: 'pc', id, name: p.name, sub: `${money(p.spc)}/pc`, q: num(l.pc), amt: num(l.pc) * num(p.spc) });
    if (num(l.pk) > 0) cartRows.push({ type: 'pk', id, name: p.name + ' (Pack)', sub: `${money(p.spk)}/pk`, q: num(l.pk), amt: num(l.pk) * num(p.spk) });
  }
  for (const [id, x] of Object.entries(d.drinks)) {
    const m = drk(id);
    if (!m || !num(x.q)) continue;
    cartRows.push({ type: 'dr', id, name: m.name, sub: `${money(m.sell)}/unit`, q: num(x.q), amt: num(x.q) * num(m.sell) });
  }

  const staffCanSubmitDayEnd = S.role === 'staff' && S.mode === 'supabase' && canAccessSection(S.sbProfile, 'sales');
  const pendStaffIds = staffCanSubmitDayEnd ? staffPendingPosIds() : new Set();
  const readyForStaffSend = openToday.filter(o => !pendStaffIds.has(o.id));
  const pendingStaffSent = openToday.filter(o => pendStaffIds.has(o.id));
  const isToday = d.date === today();
  const headerHtml = `${offlineNote}${conflictNote}
    <div class="row" style="margin-bottom:10px">
      <h2>POS Counter</h2>
      <span class="sp"></span>
      <select id="posOutlet" style="width:auto;min-height:36px;padding:5px 10px" ${outlets.length <= 1 ? 'disabled' : ''}>${outlets.map(o => `<option ${d.outlet === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>
      <input type="date" id="posDate" value="${d.date}" style="width:148px;min-height:36px;padding:5px 10px">
      ${!isToday ? '<button type="button" class="btn sm" data-act="posToday">Today</button>' : ''}
    </div>
    ${!isToday ? `<div class="draft-bar" style="margin-bottom:10px"><span>Showing orders for <b>${esc(d.date)}</b> (not today ${esc(today())}).</span><span class="sp"></span><button type="button" class="btn sm pri" data-act="posToday">Jump to Today</button></div>` : ''}
    <div class="subtabs">
      <button type="button" class="chip" data-psub="sell" aria-pressed="${d.sub === 'sell'}">New Order</button>
      <button type="button" class="chip" data-psub="orders" aria-pressed="${d.sub === 'orders'}">Today's Orders (${allPos.filter(o => o.status !== 'void').length}) · ${money(dayTotal)}</button>
      ${S.role === 'admin' && openToday.length ? `<button type="button" class="btn sm pri" style="margin-left:auto" data-act="posCloseDay">Close POS (${openToday.length}) → Sales</button>` : ''}
      ${staffCanSubmitDayEnd && readyForStaffSend.length ? `<button type="button" class="btn sm pri" style="margin-left:auto" data-act="posSendDayEnd">Close &amp; Send Report (${readyForStaffSend.length}) →</button>` : ''}
    </div>
    ${staffCanSubmitDayEnd && pendingStaffSent.length && !readyForStaffSend.length ? `<div class="draft-bar" style="margin-bottom:10px;background:var(--good-soft);border-color:var(--good)"><span><b>${pendingStaffSent.length} POS order(s)</b> already sent to owner and waiting for approval.</span></div>` : ''}`;

  if (d.sub === 'orders') {
    const sorted = [...allPos].sort((a, b) => (b.at || 0) - (a.at || 0));
    v.innerHTML = `${headerHtml}
      <div class="grid kpis" style="margin-bottom:12px">
        ${kpi('POS Sales Today', money(dayTotal), `${allPos.filter(o => o.status !== 'void').length} paid orders`)}
        ${kpi('Cash Sales', money(dayCash), 'Cash drawer')}
        ${kpi('Digital / Due', money(dayDig), 'bKash, QR, Card, Apps, Due')}
        ${kpi('Open (Unclosed)', openToday.length, openToday.length ? (S.role === 'admin' ? 'Live in Home & Stock' : 'Ready to Close & Send') : 'All posted to Sales')}
      </div>
      <div class="card">
        <div class="row" style="margin-bottom:8px"><h3>Orders — ${esc(d.outlet)} (${esc(d.date)})</h3><span class="sp"></span>${S.role === 'admin' && openToday.length ? '<button type="button" class="btn sm pri" data-act="posCloseDay">Close &amp; Post to Daily Sales</button>' : ''}${staffCanSubmitDayEnd && readyForStaffSend.length ? `<button type="button" class="btn sm pri" data-act="posSendDayEnd">Close &amp; Send Report (${readyForStaffSend.length})</button>` : ''}</div>
        ${sorted.length ? sorted.map(o => {
          const c = calcPosOrder(o, S.data.products, S.data.drinks);
          const pm = (PAY_METHODS.find(x => x.k === o.payMethod) || { name: o.payMethod }).name;
          const settledSale = o.settledSaleId ? (S.data.sales || []).find(s => s.id === o.settledSaleId) : null;
          const isOrphanPosted = !!o.settledSaleId && S.role === 'admin' && !settledSale;
          const settled = !!o.settledSaleId;
          const isSentPending = !settled && pendStaffIds.has(o.id);
          const tagCls = o.status === 'void' ? 'out' : isOrphanPosted ? 'low' : isSentPending ? 'low' : settled ? 'ok' : 'low';
          const tagLbl = o.status === 'void' ? 'Void / Cancelled' : isOrphanPosted ? 'Unlinked (Reopen)' : isSentPending ? 'Sent (Pending)' : settled ? 'Posted' : 'Open';
          return `<div class="pos-order ${o.status === 'void' ? 'void' : ''}">
            <div class="row" style="gap:6px">
              <b>${esc(o.num)}</b>
              <span class="small muted">${new Date(o.at || Date.now()).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} · ${esc(o.staff || 'POS')}</span>
              <span class="tag ${tagCls}">${tagLbl}</span>
              <span class="sp"></span>
              <b>${money(c.total)}</b>
            </div>
            <div class="row small muted" style="margin-top:4px;gap:8px">
              <span>${esc(pm)}${o.customer ? ' · ' + esc(o.customer) : ''} · ${Math.round(c.itemCount)} item(s)</span>
              <span class="sp"></span>
              <button type="button" class="btn sm" data-act="posReceipt" data-id="${o.id}">Receipt</button>
              ${o.status === 'void' ? `<button type="button" class="btn sm" data-act="posRestore" data-id="${o.id}">Restore</button>` : ''}
              ${o.status !== 'void' && settled && S.role === 'admin' ? `<button type="button" class="btn sm" data-act="posReopen" data-id="${o.id}">Reopen</button>` : ''}
              ${o.status !== 'void' && (!settled || S.role === 'admin') ? `<button type="button" class="btn sm danger" data-act="posVoid" data-id="${o.id}">Cancel / Void</button>` : ''}
            </div>
          </div>`;
        }).join('') : '<div class="empty">No POS orders yet for this date and outlet.</div>'}
      </div>
      <div class="note">${S.role === 'admin' ? 'Tap <b>Cancel / Void</b> to cancel a wrong order (even if already Posted — if it belonged to a POS-only Sales Report, that report updates automatically). Use <b>Restore</b> to undo a void.' : 'Tap <b>Close &amp; Send Report</b> anytime to load all open orders into your Sales Report, add costs &amp; cash counted, and send to the owner. Wrong open orders can be cancelled with <b>Cancel / Void</b>.'}</div>`;
    bindPosEvents(v, d);
    return;
  }

  const cartPanelHtml = `<div class="card pos-cart-panel ${d.cartOpen ? 'open' : ''}" id="posCartPanel">
    <div class="row" style="margin-bottom:8px">
      <h3>Current Order</h3>
      <span class="sp"></span>
      ${cartRows.length ? '<button type="button" class="btn sm danger" data-act="posClear">Clear</button>' : ''}
      ${d.cartOpen ? '<button type="button" class="btn sm" data-act="posCloseCart">Close</button>' : ''}
    </div>
    ${cartRows.length ? `<div>${cartRows.map(r => `<div class="citem">
      <div style="min-width:0"><b>${esc(r.name)}</b><div class="small muted">${r.sub} · <b>${money(r.amt)}</b></div></div>
      <div class="qtyctl">
        <button type="button" data-qact="dec" data-t="${r.type}" data-id="${r.id}" aria-label="Decrease">−</button>
        <span>${r.q}</span>
        <button type="button" data-qact="inc" data-t="${r.type}" data-id="${r.id}" aria-label="Increase">+</button>
      </div>
    </div>`).join('')}</div>` : '<div class="empty" style="padding:18px 8px">Tap items to add them to this order.</div>'}
    <div style="border-top:1px solid var(--line);margin-top:10px;padding-top:10px">
      <div class="in2" style="margin-top:0">
        <label class="f">Discount (৳)<input type="number" id="posDisc" inputmode="decimal" min="0" value="${esc(d.discount)}" placeholder="0" style="min-height:36px;padding:5px 8px"></label>
        <label class="f">Customer (opt)<input id="posCust" value="${esc(d.customer)}" placeholder="Name / phone" style="min-height:36px;padding:5px 8px"></label>
      </div>
      <div class="small muted" style="margin:10px 0 4px">Payment method</div>
      <div class="pay-chips">${PAY_METHODS.map(pm => `<button type="button" class="chip" data-pm="${pm.k}" aria-pressed="${d.payMethod === pm.k}">${pm.name}</button>`).join('')}</div>
      ${d.payMethod === 'cash' ? `<div style="margin-top:8px">
        <label class="f">Cash received (৳)<input type="number" id="posPaid" inputmode="decimal" min="0" value="${esc(d.paid)}" placeholder="${Math.round(orderCalc.total)}" style="min-height:38px;padding:5px 8px"></label>
        <div class="quick-cash">
          <button type="button" data-qc="${Math.round(orderCalc.total)}">Exact</button>
          <button type="button" data-qc="100">৳100</button>
          <button type="button" data-qc="500">৳500</button>
          <button type="button" data-qc="1000">৳1000</button>
          <button type="button" data-qc="2000">৳2000</button>
        </div>
        ${d.paid !== '' && orderCalc.total > 0 ? `<div class="change-box ${num(d.paid) < orderCalc.total ? 'short' : ''}"><span>${num(d.paid) < orderCalc.total ? 'Short by' : 'Change to return'}</span><span>${money(Math.abs(num(d.paid) - orderCalc.total))}</span></div>` : ''}
      </div>` : ''}
      <label class="f" style="margin-top:8px">Note (optional)<input id="posNote" value="${esc(d.note)}" placeholder="Table / takeaway / ref" style="min-height:36px;padding:5px 8px"></label>
      <div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--line)">
        ${orderCalc.discount > 0 ? `<div class="orow small"><span>Subtotal</span><b>${money(orderCalc.subtotal)}</b></div><div class="orow small"><span>Discount</span><b>−${money(orderCalc.discount)}</b></div>` : ''}
        <div class="orow" style="border:0;font-size:18px;font-family:var(--font-head)"><span>Total</span><b>${money(orderCalc.total)}</b></div>
      </div>
      <button type="button" class="btn pri" style="width:100%;min-height:46px;font-size:15px;margin-top:6px" data-act="posCheckout" ${!cartRows.length ? 'disabled' : ''}>Complete Sale · ${money(orderCalc.total)}</button>
    </div>
  </div>`;

  v.innerHTML = `${headerHtml}
    <div class="pos-layout">
      <div>
        <div class="pos-catbar">
          <button type="button" class="chip" data-pcat="all" aria-pressed="${d.cat === 'all'}">All (${ps.length + ds.length})</button>
          <button type="button" class="chip" data-pcat="cp" aria-pressed="${d.cat === 'cp'}">CP Food (${ps.length})</button>
          <button type="button" class="chip" data-pcat="drink" aria-pressed="${d.cat === 'drink'}">Drinks (${ds.length})</button>
          <input type="search" id="posSearch" placeholder="Search menu…" value="${esc(d.q)}" style="flex:1;min-width:140px;min-height:36px;padding:5px 10px">
        </div>
        <div class="pos-grid">
          ${cpFiltered.map(p => {
            const l = d.lines[p.id] || {};
            const inCart = num(l.pc) + num(l.pk);
            const left = st.cp[p.id];
            const hasLeft = left != null;
            const oos = hasLeft && left <= 0;
            const low = hasLeft && left > 0 && left <= (p.minPk || 0) * safePpk(p.ppk);
            return `<div class="pcard ${inCart ? 'incart' : ''} ${oos ? 'oos' : ''}" data-add="pc" data-id="${p.id}" role="button" tabindex="0">
              ${inCart ? `<span class="qbadge">${inCart}</span>` : ''}
              <div>
                <div class="pname">${esc(p.name)}</div>
                <div class="pprice">${money(p.spc)}<span class="small muted">/pc</span></div>
              </div>
              <div>
                <div class="pmeta">
                  <span>${safePpk(p.ppk)}/pk</span>
                  ${hasLeft ? `<span class="tag ${oos ? 'out' : low ? 'low' : 'ok'}" style="padding:0 5px;font-size:10px">${packs(left, p.ppk)}</span>` : ''}
                </div>
                ${safePpk(p.ppk) > 1 ? `<button type="button" class="pkbtn" data-add="pk" data-id="${p.id}">+1 Pack (${money(p.spk)})</button>` : ''}
              </div>
            </div>`;
          }).join('')}
          ${drFiltered.map(x => {
            const qIn = num((d.drinks[x.id] || {}).q);
            const left = st.dr[x.id];
            const hasLeft = left != null;
            const oos = hasLeft && left <= 0;
            const low = hasLeft && left > 0 && num(x.minQty) > 0 && left <= num(x.minQty);
            return `<div class="pcard ${qIn ? 'incart' : ''} ${oos ? 'oos' : ''}" data-add="dr" data-id="${x.id}" role="button" tabindex="0">
              ${qIn ? `<span class="qbadge">${qIn}</span>` : ''}
              <div>
                <div class="pname">${esc(x.name)}</div>
                <div class="pprice">${money(x.sell)}</div>
              </div>
              <div class="pmeta">
                <span>Drink</span>
                ${hasLeft ? `<span class="tag ${oos ? 'out' : low ? 'low' : 'ok'}" style="padding:0 5px;font-size:10px">${Math.round(left)}</span>` : ''}
              </div>
            </div>`;
          }).join('')}
        </div>
        ${!cpFiltered.length && !drFiltered.length ? '<div class="empty card">No menu items match. Load the sample menu in Home or add items in Setup.</div>' : ''}
      </div>
      ${cartPanelHtml}
    </div>
    ${d.cartOpen ? '<div class="cart-backdrop" data-act="posCloseCart"></div>' : ''}
    ${!d.cartOpen ? `<button type="button" class="pos-cart-bar" data-act="posOpenCart"><span>${Math.round(orderCalc.itemCount)} item(s)</span><span class="sp" style="text-align:left">${money(orderCalc.total)}</span><span>Checkout →</span></button>` : ''}`;

  bindPosEvents(v, d);
}

function bindPosEvents(v, d) {
  v.onchange = e => {
    const t = e.target;
    if (t.id === 'posOutlet') { d.outlet = t.value; lsSet('cpfs-outlet', t.value); savePosDraft(); render(); }
    if (t.id === 'posDate') { d.date = t.value || today(); savePosDraft(); render(); }
  };
  v.oninput = e => {
    const t = e.target;
    if (t.id === 'posSearch') {
      d.q = t.value;
      const pos = t.selectionStart;
      savePosDraft();
      render();
      const n = $('#posSearch');
      if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (x) {} }
      return;
    }
    if (t.id === 'posDisc') { d.discount = t.value; savePosDraft(); render(); const n = $('#posDisc'); if (n) n.focus(); }
    if (t.id === 'posPaid') { d.paid = t.value; savePosDraft(); render(); const n = $('#posPaid'); if (n) n.focus(); }
    if (t.id === 'posCust') { d.customer = t.value; savePosDraft(); }
    if (t.id === 'posNote') { d.note = t.value; savePosDraft(); }
  };
  v.onclick = async e => {
    const psub = e.target.closest('[data-psub]');
    if (psub) { d.sub = psub.dataset.psub; savePosDraft(); render(); return; }
    const pcat = e.target.closest('[data-pcat]');
    if (pcat) { d.cat = pcat.dataset.pcat; savePosDraft(); render(); return; }
    const pm = e.target.closest('[data-pm]');
    if (pm) { d.payMethod = pm.dataset.pm; savePosDraft(); render(); return; }
    const qc = e.target.closest('[data-qc]');
    if (qc) { d.paid = qc.dataset.qc; savePosDraft(); render(); return; }

    const add = e.target.closest('[data-add]');
    if (add) {
      e.stopPropagation();
      const kind = add.dataset.add;
      const id = add.dataset.id;
      if (kind === 'pc' || kind === 'pk') {
        const p = prod(id); if (!p) return;
        const cur = d.lines[id] = d.lines[id] || { pk: 0, pc: 0, ppk: safePpk(p.ppk), bpk: num(p.bpk), spk: num(p.spk), spc: num(p.spc) };
        cur[kind] = num(cur[kind]) + 1;
      } else {
        const m = drk(id); if (!m) return;
        const cur = d.drinks[id] = d.drinks[id] || { q: 0, sell: num(m.sell), amt: 0, c: num(m.cost) };
        cur.q = num(cur.q) + 1;
        cur.amt = cur.q * num(m.sell);
      }
      savePosDraft();
      render();
      return;
    }

    const qb = e.target.closest('[data-qact]');
    if (qb) {
      const { qact, t, id } = qb.dataset;
      const delta = qact === 'inc' ? 1 : -1;
      if (t === 'pc' || t === 'pk') {
        const cur = d.lines[id]; if (!cur) return;
        cur[t] = Math.max(0, num(cur[t]) + delta);
        if (!num(cur.pc) && !num(cur.pk)) delete d.lines[id];
      } else {
        const cur = d.drinks[id]; if (!cur) return;
        cur.q = Math.max(0, num(cur.q) + delta);
        cur.amt = cur.q * num(cur.sell);
        if (!cur.q) delete d.drinks[id];
      }
      savePosDraft();
      render();
      return;
    }

    const b = e.target.closest('[data-act]');
    if (!b) return;
    const a = b.dataset.act;
    if (a === 'posToday') { d.date = today(); savePosDraft(); render(); return; }
    if (a === 'posOpenCart') { d.cartOpen = true; render(); return; }
    if (a === 'posCloseCart') { d.cartOpen = false; render(); return; }
    if (a === 'posClear') { clearPosCart(); render(); return; }
    if (a === 'syncNow') { await flushSyncQueue(true); return; }
    if (a === 'posCloseDay') { await closePosForDay(d.date, d.outlet); return; }
    if (a === 'posSendDayEnd') { loadPosIntoStaffSales(d.date, d.outlet); return; }
    if (a === 'posReceipt') {
      const o = (S.data.pos || []).find(x => x.id === b.dataset.id);
      if (o) showReceiptModal(o);
      return;
    }
    if (a === 'posRestore') {
      const o = (S.data.pos || []).find(x => x.id === b.dataset.id);
      if (!o) return;
      await Store.save('pos', { ...o, status: 'paid', voidAt: null, voidBy: null });
      toast('Order ' + o.num + ' restored');
      render();
      return;
    }
    if (a === 'posReopen') {
      armDelete(b, async () => {
        const o = (S.data.pos || []).find(x => x.id === b.dataset.id);
        if (!o) return;
        await Store.save('pos', { ...o, settledSaleId: null });
        toast('Order ' + o.num + ' reopened');
        render();
      });
      return;
    }
    if (a === 'posVoid') {
      armDelete(b, async () => {
        const o = (S.data.pos || []).find(x => x.id === b.dataset.id);
        if (!o) return;
        const oldSaleId = o.settledSaleId || null;
        await Store.save('pos', { ...o, status: 'void', settledSaleId: null, voidAt: Date.now(), voidBy: S.who || 'Staff' });
        if (oldSaleId && S.role === 'admin') {
          const sale = (S.data.sales || []).find(s => s.id === oldSaleId);
          if (sale) {
            const leftIds = (sale.posIds || []).filter(pid => pid !== o.id);
            if (sale.src === 'pos') {
              const leftOrders = (S.data.pos || []).filter(x => x && x.status !== 'void' && leftIds.includes(x.id));
              if (!leftOrders.length) {
                await Store.remove('sales', sale.id);
                toast(`Order ${o.num} cancelled · empty Sales Report removed`);
                render();
                return;
              }
              const rebuilt = aggregatePosToSale(leftOrders, {
                id: sale.id,
                date: sale.date,
                outlet: sale.outlet,
                products: S.data.products,
                drinks: S.data.drinks,
                existingSale: sale,
                merge: false,
                staff: sale.staff
              });
              await Store.save('sales', rebuilt);
              toast(`Order ${o.num} cancelled · Sales Report updated`);
              render();
              return;
            }
            await Store.save('sales', { ...sale, posIds: leftIds, posCount: leftIds.length });
            toast(`Order ${o.num} cancelled · review linked report in Records`);
            render();
            return;
          }
        }
        toast('Order ' + o.num + ' cancelled');
        render();
      });
      return;
    }
    if (a === 'posCheckout') {
      const lines = {};
      for (const [id, l] of Object.entries(d.lines)) {
        if (!num(l.pk) && !num(l.pc)) continue;
        const p = prod(id) || {};
        lines[id] = { pk: num(l.pk), pc: num(l.pc), ppk: safePpk(l.ppk || p.ppk), bpk: num(l.bpk || p.bpk), spk: num(l.spk || p.spk), spc: num(l.spc || p.spc) };
      }
      const drinks = {};
      for (const [id, x] of Object.entries(d.drinks)) {
        if (!num(x.q)) continue;
        const m = drk(id) || {};
        drinks[id] = { q: num(x.q), sell: num(x.sell || m.sell), amt: num(x.q) * num(x.sell || m.sell), c: num(x.c != null ? x.c : m.cost) };
      }
      if (!Object.keys(lines).length && !Object.keys(drinks).length) { toast('Add at least one item first'); return; }
      const calc = calcPosOrder({ lines, drinks, discount: d.discount, payMethod: d.payMethod, paid: d.paid }, S.data.products, S.data.drinks);
      const order = {
        id: uid('o'),
        num: nextOrderNo(S.data.pos || [], d.date),
        date: d.date,
        at: Date.now(),
        outlet: d.outlet,
        staff: S.who || 'POS',
        lines,
        drinks,
        discount: calc.discount,
        payMethod: d.payMethod,
        paid: d.payMethod === 'cash' && d.paid !== '' ? num(d.paid) : calc.total,
        customer: (d.customer || '').trim(),
        note: (d.note || '').trim(),
        status: 'paid',
        settledSaleId: null
      };
      b.disabled = true;
      try {
        await Store.save('pos', order);
        clearPosCart();
        toast(`Order ${order.num} saved · ${money(calc.total)}`);
        render();
        showReceiptModal(order);
      } catch (err) {
        b.disabled = false;
        toast('Could not save order: ' + (err.message || 'error'));
      }
    }
  };
}
