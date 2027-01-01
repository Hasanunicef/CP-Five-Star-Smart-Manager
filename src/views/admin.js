import { OUTLETS, OWNER_ONLY_SECTIONS, STAFF_SECTIONS } from '../data/constants.js';
import { getOpenPosOrders, normalizeOutlets, normalizePermissions } from '../lib/pos.js';
import { dlong, esc, money, num, today } from '../lib/utils.js';

function showDeleteUserModal(p, onConfirm) {
  let el = $('#deleteUserModal');
  if (el) el.remove();
  el = document.createElement('div');
  el.id = 'deleteUserModal';
  el.className = 'modal-wrap';
  el.innerHTML = `<div class="modal-card">
    <h2 style="margin-bottom:6px;color:var(--bad)">Delete user permanently?</h2>
    <p class="small" style="margin:0 0 8px">You are about to permanently delete <b>${esc(p.full_name || p.email || 'User')}</b>${p.email ? ` (${esc(p.email)})` : ''}.</p>
    <div class="note" style="margin:0 0 12px">This removes their login, profile, and unapproved submissions. Approved sales, purchases, and POS orders stay safe.</div>
    <div id="delUserErr" class="auth-err" hidden></div>
    <div class="row" style="justify-content:flex-end;gap:8px">
      <button type="button" class="btn sm" data-du="cancel">Cancel</button>
      <button type="button" class="btn sm danger-solid" data-du="confirm">Permanently Delete</button>
    </div>
  </div>`;
  document.body.appendChild(el);
  el.addEventListener('click', async e => {
    if (e.target === el) { el.remove(); return; }
    const btn = e.target.closest('[data-du]');
    if (!btn) return;
    if (btn.dataset.du === 'cancel') { el.remove(); return; }
    const errEl = $('#delUserErr');
    btn.disabled = true;
    btn.textContent = 'Deleting…';
    if (errEl) errEl.hidden = true;
    try {
      await onConfirm();
      el.remove();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = 'Permanently Delete';
      if (errEl) { errEl.hidden = false; errEl.textContent = (err && err.message) || 'Could not delete user'; }
    }
  });
}

function renderUserCard(p, activeOutlets) {
  const isMe = S.me && p.id === S.me.id;
  const perms = normalizePermissions(p.role, p.permissions);
  const outs = normalizeOutlets(p);
  const allOut = outs.includes('any');
  return `<div class="srow" data-prof="${p.id}">
    <div class="row" style="gap:8px">
      <b>${esc(p.full_name || p.email || 'User')}</b>
      <span class="tag ${p.role === 'owner' ? 'ok' : p.active ? 'ok' : 'low'}">${p.role === 'owner' ? 'Super Admin' : p.active ? 'Active' : 'Blocked / Waiting'}</span>
      ${isMe ? '<span class="small muted">(you)</span>' : ''}
      <span class="sp"></span>
      <span class="small muted">${esc(p.email || '')}</span>
    </div>
    ${p.role === 'owner' ? `<div class="small muted" style="margin-top:6px">Full access to all sections and all outlets.</div>${!isMe ? `<div class="row" style="gap:8px;margin-top:6px"><button type="button" class="btn sm" data-act="saDemote" data-id="${p.id}">Change to Staff</button><button type="button" class="btn sm danger-solid" data-act="saDeleteUser" data-id="${p.id}">Delete</button></div>` : ''}` : `
      <div style="margin-top:8px">
        <div class="small muted">Staff sections (live on mobile)</div>
        <div class="perm-grid">
          ${STAFF_SECTIONS.map(([k, lbl]) => `<label class="perm-chip"><input type="checkbox" data-pperm="${p.id}" value="${k}" ${perms.includes(k) ? 'checked' : ''}>${lbl}</label>`).join('')}
        </div>
        <div class="small muted" style="margin-top:6px">Super Admin only (protected by RLS — promote to Super Admin to grant)</div>
        <div class="perm-grid">
          ${OWNER_ONLY_SECTIONS.map(([, lbl]) => `<label class="perm-chip readonly"><input type="checkbox" disabled>${lbl}</label>`).join('')}
        </div>
      </div>
      <div style="margin-top:8px">
        <div class="small muted">Outlet access</div>
        <div class="perm-grid">
          <label class="perm-chip"><input type="checkbox" data-pout="${p.id}" value="any" ${allOut ? 'checked' : ''}>All outlets</label>
          ${activeOutlets.map(o => `<label class="perm-chip"><input type="checkbox" data-pout="${p.id}" value="${esc(o)}" ${!allOut && outs.includes(o) ? 'checked' : ''}>${esc(o)}</label>`).join('')}
        </div>
      </div>
      <div class="row" style="gap:8px;margin-top:10px">
        <button type="button" class="btn sm pri" data-act="saSaveProf" data-id="${p.id}">Save access</button>
        ${p.active ? `<button type="button" class="btn sm danger" data-act="sbBlock" data-id="${p.id}">Block</button>` : `<button type="button" class="btn sm pri" data-act="sbApprove" data-id="${p.id}">Approve / Unblock</button>`}
        <button type="button" class="btn sm" data-act="saPromote" data-id="${p.id}">Make Super Admin</button>
        <button type="button" class="btn sm danger-solid" data-act="saDeleteUser" data-id="${p.id}">Delete</button>
      </div>
    `}
  </div>`;
}

export function vSuperAdmin(v) {
  if (!S.adminSub) S.adminSub = 'staff';
  const sub = S.adminSub;
  const isCloud = S.mode === 'supabase';
  const profs = isCloud ? (S.sbProfiles || []) : [];
  const pend = isCloud ? (S.sbInbox || []).filter(i => i.status === 'pending') : pendingItems();
  const recent = isCloud ? (S.sbInbox || []).filter(i => i.status !== 'pending').slice(0, 12) : [];
  const qLen = (S.syncQueue || []).length;
  const activeOutlets = activeOutletsList();

  const header = `<div class="row" style="margin-bottom:10px">
      <h2>Super Admin Panel</h2>
      <span class="sp"></span>
      <span class="tag ${isCloud ? 'ok' : 'low'}">${isCloud ? 'Supabase Cloud' : S.mode === 'local' ? 'Local Offline' : S.mode}</span>
    </div>
    <div class="subtabs">
      <button type="button" class="chip" data-asub="staff" aria-pressed="${sub === 'staff'}">Staff &amp; Access${pend.length ? ` (${pend.length})` : ''}</button>
      <button type="button" class="chip" data-asub="system" aria-pressed="${sub === 'system'}">System &amp; Sync${qLen ? ` (${qLen})` : ''}</button>
      <button type="button" class="chip" data-asub="keys" aria-pressed="${sub === 'keys'}">Offline Staff File &amp; Keys</button>
    </div>`;

  if (sub === 'system') {
    const totalSales = (S.data.sales || []).length;
    const totalPos = (S.data.pos || []).filter(o => o && o.status !== 'void').length;
    const totalProds = (S.data.products || []).length + (S.data.drinks || []).length;
    const activeStaff = profs.filter(p => p.active && p.role !== 'owner').length;
    v.innerHTML = `${header}
      <div class="grid kpis">
        ${kpi('Sync Queue', qLen, qLen ? 'Waiting for internet' : 'All changes synced')}
        ${kpi('Active Outlets', activeOutlets.length, 'Shown across app')}
        ${kpi('Staff Accounts', activeStaff, `${profs.length} total cloud profiles`)}
        ${kpi('Records', totalSales + totalPos, `${totalSales} sales · ${totalPos} POS · ${totalProds} menu`)}
      </div>
      <div class="card sec">
        <div class="row"><h3>Offline Sync Queue</h3><span class="sp"></span>
          ${qLen ? '<button type="button" class="btn sm pri" data-act="saSyncNow">Sync now</button><button type="button" class="btn sm danger" data-act="saClearQueue">Clear queue</button>' : ''}
          ${isCloud ? '<button type="button" class="btn sm" data-act="saReloadCloud">Refresh from Cloud</button>' : ''}
        </div>
        ${qLen ? (S.syncQueue || []).slice(0, 20).map(op => `<div class="orow small"><span><b>${esc(op.op.toUpperCase())}</b> ${esc(op.col)}/${esc(op.id)}</span><span class="muted">${fmtAt(op.at)}</span></div>`).join('') : '<div class="muted small" style="margin-top:8px">No pending offline writes. Every change made offline queues here and syncs automatically when online.</div>'}
      </div>
      <div class="card sec">
        <h3>Active Outlets</h3>
        <div class="note" style="margin:4px 0 8px">Select which outlets appear in POS, Sales, Stock, and Staff permissions.</div>
        <div class="perm-grid" id="saOutletGrid">
          ${OUTLETS.map(o => `<label class="perm-chip"><input type="checkbox" data-saout="${esc(o)}" ${activeOutlets.includes(o) ? 'checked' : ''}>${esc(o)}</label>`).join('')}
        </div>
        <div class="row" style="margin-top:10px"><button type="button" class="btn pri sm" data-act="saSaveOutlets">Save active outlets</button></div>
      </div>
      <div class="card sec">
        <h3>Quick System Controls</h3>
        <div class="row" style="margin-top:8px">
          <button type="button" class="btn sm" data-act="saBackup">Download JSON Backup</button>
          <button type="button" class="btn sm" data-act="saGoSetup">Cloud &amp; Fee Setup</button>
          <button type="button" class="btn sm danger" data-act="saTrimAudit">Trim Edit History (keep 50)</button>
        </div>
      </div>`;
    bindAdminSystem(v);
    return;
  }

  if (sub === 'keys') {
    vStaffOfflineKeys(v, header);
    return;
  }

  // Staff & Access control panel
  if (!isCloud) {
    v.innerHTML = `${header}
      <div class="card">
        <h3>Cloud Login required for live multi-user permissions</h3>
        <p class="small muted" style="margin:6px 0 10px">You are currently in offline/local mode. Sign in to your Supabase Cloud account from Setup to manage staff section &amp; outlet permissions live.</p>
        <div class="row"><button type="button" class="btn pri sm" data-act="saGoSetup">Open Cloud Login (Setup)</button><button type="button" class="btn sm" data-act="saGoKeys">Use Offline Staff Keys</button></div>
      </div>`;
    v.onclick = e => {
      const asub = e.target.closest('[data-asub]'); if (asub) { S.adminSub = asub.dataset.asub; render(); return; }
      const b = e.target.closest('[data-act]'); if (!b) return;
      if (b.dataset.act === 'saGoSetup') go('setup');
      if (b.dataset.act === 'saGoKeys') { S.adminSub = 'keys'; render(); }
    };
    return;
  }

  const owners = profs.filter(p => p.role === 'owner');
  const activeStaff = profs.filter(p => p.role !== 'owner' && p.active);
  const blockedStaff = profs.filter(p => p.role !== 'owner' && !p.active);
  v.innerHTML = `${header}
    <div class="card">
      <b>Granular Role, Section &amp; Outlet Access</b>
      <div class="note" style="margin:4px 0 0">Choose which <b>sections</b> (Home, POS, Sales, Buy, Stock) and which <b>outlets</b> each staff member can access. Changes sync <b>live</b> to their phone. Postgres RLS keeps buy prices, profit, and admin tools strictly Super Admin only.</div>
    </div>
    <div class="card sec">
      <div class="row" style="margin-bottom:4px">
        <h2>Users (${profs.length})</h2>
        <span class="sp"></span>
        <button type="button" class="btn sm" data-act="saReloadCloud">Refresh</button>
      </div>
      ${profs.length ? `
        ${owners.length ? `<div class="user-group-title">Super Admins (${owners.length})</div>${owners.map(p => renderUserCard(p, activeOutlets)).join('')}` : ''}
        ${activeStaff.length ? `<div class="user-group-title">Active Staff (${activeStaff.length})</div>${activeStaff.map(p => renderUserCard(p, activeOutlets)).join('')}` : ''}
        ${blockedStaff.length ? `<div class="user-group-title warn">Blocked / Waiting Approval (${blockedStaff.length})</div>${blockedStaff.map(p => renderUserCard(p, activeOutlets)).join('')}` : ''}
      ` : '<div class="empty">No user accounts yet.</div>'}
      <div class="note"><b>Block</b> moves a user to <i>Blocked / Waiting Approval</i> and pauses their access immediately. <b>Delete</b> permanently removes their login, profile, and unapproved submissions (approved sales, purchases, and POS orders stay intact).</div>
    </div>
    <div class="card sec">
      <h2>Entries waiting (${pend.length})</h2>
      ${pend.length ? pend.map(it => {
        const P = it.payload || {};
        const posCnt = Array.isArray(P.posIds) ? P.posIds.length : 0;
        const openPosMatch = it.type === 'sale' ? getOpenPosOrders(S.data.pos || [], S.data.sales || [], it.entry_date || P.date, it.outlet || P.outlet) : [];
        let preview = '';
        try {
          if (it.type === 'sale') {
            const tmp = draftToSale({ id: 'x', outlet: P.outlet || it.outlet, date: P.date || it.entry_date, staff: 'x', lines: Object.fromEntries(Object.entries(P.lines || {}).map(([k, l]) => [k, { pk: l.pk, pc: l.pc, adj: l.adj }])), drinks: Object.fromEntries(Object.entries(P.drinks || {}).map(([k, q]) => [k, { q }])), exp: P.exp || {}, cash: P.cash || {}, note: '' });
            const c = calcSale(tmp);
            preview = `Sales ${money(c.sales)} · Costs ${money(c.cashExp)}${c.diff != null ? ` · Cash diff ${money(c.diff)}` : ''}`;
          } else {
            let t = 0;
            for (const l of Object.values(P.lines || {})) t += num(l.q) * num(l.rate);
            for (const l of Object.values(P.sup || {})) t += num(l.q) * num(l.rate);
            for (const l of Object.values(P.dr || {})) t += num(l.q) * num(l.rate);
            preview = `Purchase ${money(t)}`;
          }
        } catch (e) { preview = ''; }
        return `<div class="srow"><div class="row" style="gap:8px"><b>${esc(it.staff_name || 'Staff')}</b>${posCnt ? `<span class="tag ok">POS ×${posCnt}</span>` : ''}<span class="sp"></span><span class="small muted">${fmtAt(new Date(it.created_at).getTime())}</span></div>
        <div>${it.type === 'sale' ? 'Sales' : 'Purchase'} · ${esc(it.outlet || '')} · ${dlong(it.entry_date || today())}${preview ? ` · <b>${esc(preview)}</b>` : ''}</div>
        ${!posCnt && openPosMatch.length ? `<div class="small" style="color:var(--warn);margin-top:2px">Note: ${openPosMatch.length} open POS order(s) exist for this date &amp; outlet.</div>` : ''}
        ${posCnt ? `<div class="small muted" style="margin-top:2px">Approving saves the full day-end report and marks these ${posCnt} POS order(s) as Posted (no double-counting).</div>` : ''}
        <div class="row" style="gap:8px;margin-top:6px"><button type="button" class="btn sm pri" data-act="sbImp" data-id="${it.id}">Approve &amp; add</button><button type="button" class="btn sm danger" data-act="sbRej" data-id="${it.id}">Reject</button></div></div>`;
      }).join('') : '<div class="empty">Nothing waiting in inbox.</div>'}
      ${recent.length ? `<div class="small muted" style="margin:10px 0 4px">Recently handled</div>${recent.map(it => `<div class="orow"><span>${esc(it.staff_name || 'Staff')} · ${it.type === 'sale' ? 'Sales' : 'Purchase'} · ${esc(it.outlet)} · ${dlong(it.entry_date || today())}</span><span class="tag ${it.status === 'imported' ? 'ok' : 'out'}">${it.status === 'imported' ? 'Added' : 'Rejected'}</span></div>`).join('')}` : ''}
    </div>`;

  v.onchange = e => {
    const t = e.target;
    if (t.dataset.pout) {
      const pid = t.dataset.pout;
      if (t.value === 'any' && t.checked) {
        v.querySelectorAll(`input[data-pout="${pid}"]`).forEach(c => { if (c.value !== 'any') c.checked = false; });
      } else if (t.value !== 'any' && t.checked) {
        const anyBox = v.querySelector(`input[data-pout="${pid}"][value="any"]`);
        if (anyBox) anyBox.checked = false;
      }
    }
  };
  v.onclick = async e => {
    const asub = e.target.closest('[data-asub]'); if (asub) { S.adminSub = asub.dataset.asub; render(); return; }
    const b = e.target.closest('[data-act]'); if (!b) return;
    const a = b.dataset.act, id = b.dataset.id;
    try {
      if (a === 'saReloadCloud') {
        b.disabled = true;
        await sbLoadOwnerData();
        toast('Refreshed users & cloud data');
        render();
      }
      if (a === 'saSaveProf') {
        b.disabled = true;
        const perms = [...v.querySelectorAll(`input[data-pperm="${id}"]:checked`)].map(c => c.value);
        let outs = [...v.querySelectorAll(`input[data-pout="${id}"]:checked`)].map(c => c.value);
        if (!outs.length || outs.includes('any')) outs = ['any'];
        const primaryOutlet = outs.includes('any') ? 'any' : outs[0];
        const { data: updated, error } = await S.sb.from('profiles')
          .update({ permissions: perms, outlets: outs, outlet: primaryOutlet, updated_at: new Date().toISOString() })
          .eq('id', id)
          .select(PROFILE_COLS)
          .maybeSingle();
        if (error) throw error;
        if (!updated) throw new Error('Could not save access (database returned 0 updated rows).');
        const idx = S.sbProfiles.findIndex(x => x.id === id);
        if (idx >= 0) S.sbProfiles[idx] = updated;
        toast('Access permissions saved (synced live)');
        render();
      }
      if (a === 'saDeleteUser') {
        const target = (S.sbProfiles || []).find(x => x.id === id);
        if (!target) return;
        showDeleteUserModal(target, async () => {
          const { data: res, error } = await S.sb.rpc('admin_delete_user', { p_user_id: id });
          if (error) throw error;
          if (!res || res.deleted !== true) {
            throw new Error((res && res.reason === 'not_found') ? 'User was not found in database. Press Refresh.' : 'Database did not confirm deletion.');
          }
          await sbLoadOwnerData();
          toast('User permanently deleted');
          render();
        });
      }
      if (a === 'sbApprove' || a === 'sbBlock') {
        b.disabled = true;
        const active = a === 'sbApprove';
        const { data: updated, error } = await S.sb.from('profiles')
          .update({ active, updated_at: new Date().toISOString() })
          .eq('id', id)
          .select(PROFILE_COLS)
          .maybeSingle();
        if (error) throw error;
        if (!updated) throw new Error('Database did not update this user (0 rows changed). Check Super Admin permission.');
        const idx = S.sbProfiles.findIndex(x => x.id === id);
        if (idx >= 0) S.sbProfiles[idx] = updated;
        toast(updated.active ? 'Staff approved / unblocked' : 'Staff blocked');
        render();
      }
      if (a === 'saPromote' || a === 'saDemote') {
        armDelete(b, async () => {
          b.disabled = true;
          const role = a === 'saPromote' ? 'owner' : 'staff';
          const { data: updated, error } = await S.sb.from('profiles')
            .update({ role, active: true, updated_at: new Date().toISOString() })
            .eq('id', id)
            .select(PROFILE_COLS)
            .maybeSingle();
          if (error) throw error;
          if (!updated) throw new Error('Database did not update this role (0 rows changed).');
          const idx = S.sbProfiles.findIndex(x => x.id === id);
          if (idx >= 0) S.sbProfiles[idx] = updated;
          toast(updated.role === 'owner' ? 'Promoted to Super Admin' : 'Changed to Staff');
          render();
        });
      }
      if (a === 'sbImp' || a === 'sbRej') {
        const it = (S.sbInbox || []).find(x => x.id === id); if (!it) return;
        if (a === 'sbImp') {
          if (isDupSale({ type: it.type, id: 'sb_' + id, payload: it.payload || {} })) {
            armDelete(b, async () => {
              b.disabled = true;
              const m = await importEntry('manual', { id: 'sb_' + id, type: it.type, staffName: it.staff_name || 'Staff', payload: it.payload || {} });
              const { error: uErr } = await S.sb.from('staff_submissions').update({ status: 'imported', reviewed_by: S.me.id, reviewed_at: new Date().toISOString() }).eq('id', id);
              if (uErr) throw uErr;
              await sbLoadOwnerData();
              toast('Added: ' + m); render();
            });
            toast('A report already exists for this day & outlet — tap Confirm? to add anyway');
            return;
          }
          b.disabled = true;
          const m = await importEntry('manual', { id: 'sb_' + id, type: it.type, staffName: it.staff_name || 'Staff', payload: it.payload || {} });
          const { error: uErr } = await S.sb.from('staff_submissions').update({ status: 'imported', reviewed_by: S.me.id, reviewed_at: new Date().toISOString() }).eq('id', id);
          if (uErr) throw uErr;
          await sbLoadOwnerData();
          toast('Added: ' + m); render();
        } else {
          b.disabled = true;
          const { error: uErr } = await S.sb.from('staff_submissions').update({ status: 'rejected', reviewed_by: S.me.id, reviewed_at: new Date().toISOString() }).eq('id', id);
          if (uErr) throw uErr;
          it.status = 'rejected'; toast('Rejected'); render();
        }
      }
    } catch (err) { b.disabled = false; toast(err.message || 'Could not update'); }
  };
}

function bindAdminSystem(v) {
  v.onclick = async e => {
    const asub = e.target.closest('[data-asub]'); if (asub) { S.adminSub = asub.dataset.asub; render(); return; }
    const b = e.target.closest('[data-act]'); if (!b) return;
    const a = b.dataset.act;
    try {
      if (a === 'saSyncNow') await flushSyncQueue(true);
      if (a === 'saClearQueue') armDelete(b, () => { S.syncQueue = []; saveSyncQueue(); setPill(); toast('Sync queue cleared'); render(); });
      if (a === 'saReloadCloud') { b.disabled = true; await sbLoadOwnerData(); toast('Synced fresh data from Cloud'); render(); }
      if (a === 'saSaveOutlets') {
        const list = [...v.querySelectorAll('input[data-saout]:checked')].map(c => c.dataset.saout);
        if (!list.length) { toast('Keep at least one outlet active'); return; }
        await Store.save('settings', { id: 'outlets', list });
        toast('Active outlets saved (' + list.length + ')');
        render();
      }
      if (a === 'saBackup') {
        const j = JSON.stringify(S.data, null, 1);
        await saveFile('cp-five-star-backup-' + today() + '.json', j, 'application/json');
        toast('Backup saved');
      }
      if (a === 'saGoSetup') go('setup');
      if (a === 'saTrimAudit') armDelete(b, async () => {
        const keep = [...S.data.audit].sort((x, y) => y.at - x.at).slice(0, 50);
        const drop = S.data.audit.filter(x => !keep.some(k => k.id === x.id));
        if (S.mode === 'cloud' || S.mode === 'supabase') { for (const x of drop) await Store._remove('audit', x.id); }
        else { S.data.audit = keep; Store.persist(); }
        toast('Edit history trimmed to latest 50'); render();
      });
    } catch (err) { toast(err.message || 'Action failed'); }
  };
}

function vStaffOfflineKeys(v, header) {
  v.innerHTML = `${header}
  <div class="card"><h2>Staff keys (for offline staff file)</h2><div class="note" style="margin:0 0 8px">Give each staff member their own key. Their WhatsApp entries are accepted only while the key is Active.</div>
   ${S.data.settings.filter(x => x.id.startsWith('key_')).map(k => `<div class="srow"><div class="row" style="gap:8px"><b>${esc(k.name)}</b><span class="tag ${k.status === 'active' ? 'ok' : 'out'}">${k.status === 'active' ? 'Active' : 'Blocked'}</span><span class="sp"></span><code style="font-size:16px;letter-spacing:1px">${esc(k.id.slice(4))}</code></div><div class="small muted">${esc(k.outlet === 'any' || !k.outlet ? 'Any outlet' : k.outlet)}${k.device ? ' · ' + esc(k.device) : ''}</div>
   <div class="row" style="gap:8px;margin-top:6px"><button class="btn sm ${k.status === 'active' ? 'danger' : 'pri'}" data-act="keyToggle" data-id="${k.id}">${k.status === 'active' ? 'Block' : 'Unblock'}</button><button class="btn sm danger" data-act="keyDel" data-id="${k.id}">Remove</button></div></div>`).join('') || '<div class="empty">No keys yet.</div>'}
   <div class="fgrid" style="margin-top:10px"><label class="f">Staff name<input id="kName" placeholder="e.g. Karim"></label><label class="f">Outlet<select id="kOut"><option value="any">Any outlet</option>${activeOutletsList().map(o => `<option>${esc(o)}</option>`).join('')}</select></label><label class="f">Phone note<input id="kDev" placeholder="e.g. Samsung A14"></label></div>
   <div class="row" style="margin-top:8px"><button class="btn pri" data-act="keyAdd">Create key</button></div></div>
  <div class="card sec"><h2>Staff entry file (WhatsApp mode)</h2><p class="muted" style="margin:0 0 8px">A small offline HTML file with only entry screens (no profit or buy cost). Send it to staff on WhatsApp.</p>
   <label class="f">Your WhatsApp number for replies (e.g. 8801XXXXXXXXX)<input id="waNum" inputmode="tel" value="${esc(staffCfg().wa || '')}" placeholder="8801XXXXXXXXX"></label>
   <div class="row" style="margin-top:8px"><button class="btn pri" data-act="dlFile">Download staff file</button><button class="btn danger" data-act="oldFiles">Stop old files</button><button class="btn" data-act="copyUpd">Copy daily update message</button></div></div>
  <div class="card sec"><h2>Entries sent by WhatsApp</h2>
   <label class="f" style="margin-bottom:8px">Choose a WhatsApp chat export (.txt)<input type="file" id="chatFile" accept=".txt,text/plain"></label>
   <textarea id="pasteBox" rows="4" placeholder="Paste the staff message(s)"></textarea><div class="row" style="margin-top:8px"><button class="btn pri" data-act="impCode">Add entry</button></div></div>`;
  v.onchange = async e => {
    if (e.target.id === 'chatFile' && e.target.files[0]) { const f = e.target.files[0]; try { toast(await importCodes(await f.text())); } catch (err) { toast('Could not read that file'); } e.target.value = ''; return; }
    if (e.target.id === 'waNum') { await setStaffCfg({ wa: e.target.value.replace(/\D/g, '') }); toast('Number saved'); }
  };
  v.onclick = async e => {
    const asub = e.target.closest('[data-asub]'); if (asub) { S.adminSub = asub.dataset.asub; render(); return; }
    const b = e.target.closest('[data-act]'); if (!b) return;
    const a = b.dataset.act, id = b.dataset.id;
    try {
      if (a === 'dlFile') { await saveFile('CP-Five-Star-Staff-Entry.html', buildStaffFile(), 'text/html'); toast('Staff file saved.'); }
      if (a === 'oldFiles') armDelete(b, async () => { const nv = (staffCfg().fileVer || 1) + 1; await setStaffCfg({ fileVer: nv, minVer: nv }); toast('Old files stopped.'); });
      if (a === 'impCode') { const txt = $('#pasteBox').value || ''; if (!txt.trim()) { toast('Paste the message first'); return; } const m = await importCodes(txt); $('#pasteBox').value = ''; toast(m); render(); }
      if (a === 'copyUpd') { const t = ownerUpdateText(); try { await navigator.clipboard.writeText(t); toast('Update copied.'); } catch (err) { $('#pasteBox').value = t; $('#pasteBox').select(); toast('Select & copy text'); } }
      if (a === 'keyAdd') { const n = $('#kName').value.trim(); if (!n) { toast('Enter the staff name'); return; } await Store.save('settings', { id: 'key_' + newKey(), name: n, outlet: $('#kOut').value, device: $('#kDev').value.trim(), status: 'active', at: Date.now() }); toast('Key created'); render(); }
      if (a === 'keyToggle') { const k = S.data.settings.find(x => x.id === id); if (k) { await Store.save('settings', { ...k, status: k.status === 'active' ? 'blocked' : 'active' }); render(); } }
      if (a === 'keyDel') armDelete(b, async () => { await Store.remove('settings', id); toast('Key removed'); render(); });
    } catch (err) { toast('Could not complete: ' + (err.message || 'error')); }
  };
}
