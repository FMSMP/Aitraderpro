/* AI Trader Pro — shared UI components: toast, modal, banners, stats, trade modal */
window.UI = (function () {
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function toast(msg, kind) {
    let host = document.getElementById('toast-host');
    if (!host) { host = document.createElement('div'); host.id = 'toast-host'; document.body.appendChild(host); }
    host.setAttribute('role', 'status'); host.setAttribute('aria-live', 'polite');
    const el = document.createElement('div');
    el.className = 'toast ' + (kind || '');
    el.textContent = msg;
    host.appendChild(el);
    setTimeout(() => el.classList.add('show'), 10);
    setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 350); }, 4200);
  }

  function modal(html, opts) {
    const wrap = document.createElement('div');
    const prevFocus = document.activeElement;
    wrap.className = 'modal-wrap';
    wrap.innerHTML = `<div class="modal ${opts && opts.wide ? 'wide' : ''}" role="dialog" aria-modal="true">${html}</div>`;
    wrap.addEventListener('click', e => { if (e.target === wrap) close(); });
    document.body.appendChild(wrap);
    function onKey(e) {
      if (e.key === 'Escape' && wrap === document.body.querySelector('.modal-wrap:last-of-type')) close();
    }
    function close() {
      document.removeEventListener('keydown', onKey);
      wrap.remove();
      if (prevFocus && prevFocus.focus) { try { prevFocus.focus({ preventScroll: true }); } catch (_) { /* ignore */ } }
      if (opts && opts.onClose) opts.onClose();
    }
    document.addEventListener('keydown', onKey);
    wrap.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', close));
    const first = wrap.querySelector('input, select, button.btn:not(.ghost)');
    if (first) setTimeout(() => { try { first.focus({ preventScroll: true }); } catch (_) { /* ignore */ } }, 30);
    return { el: wrap, close };
  }

  function confirm(title, text, okLabel, danger, onOk) {
    const m = modal(`
      <h3>${esc(title)}</h3>
      <p class="dim">${esc(text)}</p>
      <div class="row gap end">
        <button class="btn ghost" data-close>انصراف</button>
        <button class="btn ${danger ? 'danger' : ''}" id="cf-ok">${esc(okLabel || 'تأیید')}</button>
      </div>`);
    m.el.querySelector('#cf-ok').addEventListener('click', () => { m.close(); onOk(); });
  }

  function errorBanner(msg, retry) {
    const el = document.createElement('div');
    el.className = 'error-banner';
    el.innerHTML = `<div>⚠️ ${esc(msg)}</div>`;
    if (retry) {
      const b = document.createElement('button');
      b.className = 'btn small ghost'; b.textContent = 'تلاش مجدد';
      b.addEventListener('click', retry);
      el.appendChild(b);
    }
    return el;
  }

  function loading(msg) {
    return `<div class="loading"><div class="spinner"></div><div class="dim">${esc(msg || 'در حال دریافت داده…')}</div></div>`;
  }

  function stamp(key) {
    const s = API.getStamp(key);
    return `<div class="stamp">آخرین به‌روزرسانی: ${s ? F.time(s.toISOString()) : '—'}</div>`;
  }

  function dataBadge(source, simulated) {
    if (!source) return '';
    const sim = simulated ? `<span class="badge sim">شبیه‌سازی</span>` : '';
    return `<span class="badge src">منبع: ${esc(source)}</span> ${sim}`;
  }

  function stat(label, value, color) {
    return `<div class="stat"><div class="dim small">${esc(label)}</div><div class="stat-v ${color || ''}">${value}</div></div>`;
  }

  function pctBadge(v) {
    if (v == null) return '<span class="pct neutral">—</span>';
    const cls = v >= 0 ? 'up' : 'down';
    return `<span class="pct ${cls}">${F.pct(v)}</span>`;
  }

  function typeBadge(t) {
    if (t === 'buy') return '<span class="badge buy">خرید</span>';
    if (t === 'sell') return '<span class="badge sell">فروش</span>';
    return '<span class="badge neutral">عدم معامله</span>';
  }

  function qualityBar(q) {
    const v = Math.max(0, Math.min(100, q || 0));
    const cls = v >= 70 ? 'up' : v >= 55 ? 'warn' : 'neutral';
    return `<div class="quality"><div class="quality-bar"><div class="${cls}" style="width:${v}%"></div></div><span class="small dim">${F.num(q, 0)}</span></div>`;
  }

  // ---------- trade modal (paper) ----------
  function tradeModal(market, symbol, side, refPrice, cash) {
    const isBuy = side === 'buy';
    const m = modal(`
      <h3 class="${isBuy ? 'up' : 'down'}">${isBuy ? 'خرید آزمایشی' : 'فروش آزمایشی (شورت)'} — ${esc(F.pair(symbol, market))}</h3>
      <div class="dim small">قیمت لحظه‌ای: ${F.price(refPrice)} ${dataBadge('')}</div>
      <div class="row gap wrap" id="tm-pcts">
        ${['25','50','75','100'].map(p => `<button class="chip small" data-p="${p}">${F.fa(p)}٪</button>`).join('')}
      </div>
      <div class="row gap">
        <label class="grow"><span class="small dim">حجم (واحد دارایی)</span>
          <input id="tm-qty" type="number" inputmode="decimal" placeholder="${F.qty((cash||0) * 0.25 / (refPrice || 1))}"></label>
        <label class="grow"><span class="small dim">حد ضرر</span>
          <input id="tm-sl" type="number" inputmode="decimal" placeholder="اختیاری"></label>
        <label class="grow"><span class="small dim">حد سود</span>
          <input id="tm-tp" type="number" inputmode="decimal" placeholder="اختیاری"></label>
      </div>
      <div class="small dim" id="tm-est">ارزش معامله و کارمزد تخمینی (۰٫۱٪) پس از ورود حجم نمایش داده می‌شود؛ کارمزد و لغزش هنگام اجرا اعمال می‌شود.</div>
      <div class="msg err" id="tm-err" style="display:none"></div>
      <div class="row gap end">
        <button class="btn ghost" data-close>انصراف</button>
        <button class="btn ${isBuy ? 'buy' : 'sell'}" id="tm-go">${isBuy ? 'ثبت خرید آزمایشی' : 'ثبت فروش آزمایشی'}</button>
      </div>`, { onClose: null });

    const qEl = m.el.querySelector('#tm-qty'), est = m.el.querySelector('#tm-est');
    const err = m.el.querySelector('#tm-err');
    m.el.querySelectorAll('#tm-pcts .chip').forEach(ch => ch.addEventListener('click', () => {
      qEl.value = ((cash || 0) * (+ch.dataset.p / 100) / (refPrice || 1)).toFixed(6);
      estUpdate();
    }));
    function estUpdate() {
      const q = parseFloat(qEl.value) || 0;
      const notional = q * (refPrice || 0);
      est.textContent = `ارزش معامله: ${F.money(notional)} • کارمزد تخمینی: ${F.money(notional * 0.001)} • حداقل ۱۰ دلار`;
    }
    qEl.addEventListener('input', estUpdate);

    const goBtn = m.el.querySelector('#tm-go');
    goBtn.addEventListener('click', async () => {
      const q = parseFloat(qEl.value) || null;
      const tp = parseFloat(m.el.querySelector('#tm-tp').value) || null;
      const sl = parseFloat(m.el.querySelector('#tm-sl').value) || null;
      err.style.display = 'none';
      if (!q && !sl) { err.textContent = 'حجم معامله یا حد ضرر را وارد کنید (با حد ضرر، حجم بر اساس ریسک محاسبه می‌شود).'; err.style.display = 'block'; return; }
      if (goBtn.disabled) return;
      goBtn.disabled = true;   // prevent double submit
      try {
        const d = await API.post('/api/trade', { symbol, market, side, qty: q, tp_price: tp, sl_price: sl });
        toast(d.message || 'معامله آزمایشی باز شد', 'ok');
        m.close();
        document.dispatchEvent(new CustomEvent('atp-refresh'));
      } catch (e) {
        err.textContent = API.errorFa(e); err.style.display = 'block';
        goBtn.disabled = false;
      }
    });
  }

  function marketStatus(open, statusFa) {
    return `<span class="badge ${open ? 'buy' : 'neutral'}">${open ? '🟢 باز' : '⚪ ' + esc(statusFa || 'بسته')}</span>`;
  }

  return { esc, toast, modal, confirm, errorBanner, loading, stamp, dataBadge, stat,
           pctBadge, typeBadge, qualityBar, tradeModal, marketStatus };
})();
