/* AI Trader Pro — format helpers */
window.F = (function () {
  const FA_ON = () => localStorage.getItem('aitrader_fa') === '1';
  const FA_DIGITS = ['۰','۱','۲','۳','۴','۵','۶','۷','۸','۹'];

  function fa(s) {
    if (!FA_ON()) return String(s);
    return String(s).replace(/[0-9]/g, d => FA_DIGITS[+d]);
  }

  function grouped(v, dec) {
    if (v == null || isNaN(v)) return '—';
    const neg = v < 0;
    const abs = Math.abs(v);
    let s;
    if (dec === undefined) {
      if (abs >= 1000) s = abs.toLocaleString('en-US', { maximumFractionDigits: 2 });
      else if (abs >= 1) s = abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
      else s = abs.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 6 });
    } else {
      s = abs.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    }
    return (neg ? '−' : '') + s;
  }

  // The backend sends UTC timestamps without a zone suffix; treat those as UTC (not local time).
  function parseIso(iso) {
    if (!iso) return null;
    let s = String(iso);
    if (!/(z|[+-]\d\d:?\d\d)$/i.test(s)) s += 'Z';
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
  }

  return {
    fa, parseIso,
    money(v, suffix) { return fa(grouped(v, 2)) + (suffix === undefined ? ' $' : suffix); },
    price(v) { return fa(grouped(v)); },
    irt(v) {
      if (v == null || isNaN(v) || v <= 0) return '—';
      const d = v >= 1000 ? 0 : v >= 10 ? 1 : 3;
      return fa(grouped(v, d)) + ' تومان';
    },
    /** price in USD(T) + Toman; carries data-live so the global updater keeps it fresh */
    live(market, symbol, usd, irt, opts) {
      opts = opts || {};
      const px = (market ? ' data-live="' + market + '|' + String(symbol).replace(/"/g, '') + '"' : '');
      const irtTxt = irt ? F.irt(irt) : '—';
      return '<span class="px2"' + px + '><b class="px-usd">' + fa(grouped(usd)) + (opts.noSuffix ? '' : ' <i>$</i>') + '</b>' +
        '<span class="px-irt">' + irtTxt + '</span></span>';
    },
    qty(v) { return fa(grouped(v, 4)); },
    num(v, d) { return fa(grouped(v, d)); },
    pct(v, signed) {
      if (v == null || isNaN(v)) return '—';
      const s = (signed !== false && v > 0 ? '+' : '') + grouped(v, 2) + '٪';
      return fa(s);
    },
    time(iso) {
      const d = parseIso(iso);
      if (!d) return '—';
      const p = n => String(n).padStart(2, '0');
      return fa(p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()));
    },
    ago(iso) {
      const t = parseIso(iso);
      if (!t) return '—';
      const d = (Date.now() - t.getTime()) / 1000;
      if (d < 5) return 'همین الان';
      if (d < 60) return fa(Math.floor(d) + ' ثانیه پیش');
      if (d < 3600) return fa(Math.floor(d / 60) + ' دقیقه پیش');
      if (d < 86400) return fa(Math.floor(d / 3600) + ' ساعت پیش');
      return fa(Math.floor(d / 86400) + ' روز پیش');
    },
    clock() {
      const d = new Date();
      const p = n => String(n).padStart(2, '0');
      return fa(p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()));
    },
    reason(r) {
      return ({
        tp: 'حد سود', sl: 'حد ضرر', manual: 'بستن دستی', emergency: 'توقف اضطراری',
        max_hold: 'پایان مهلت نگهداری', bot_signal: 'سیگنال معکوس', end_of_data: 'پایان داده',
      })[r] || (r || '—');
    },
    side(s) { return s === 'long' ? 'خرید' : s === 'short' ? 'فروش شورت' : '—'; },
    market(m) { return ({ crypto: 'ارز دیجیتال', gold: 'طلا و فلزات', forex: 'فارکس', stocks: 'سهام' })[m] || (m || '—'); },
    tf(t) { return ({ '1m': '۱ دقیقه', '5m': '۵ دقیقه', '15m': '۱۵ دقیقه', '30m': '۳۰ دقیقه', '1h': '۱ ساعته', '4h': '۴ ساعته', '1d': 'روزانه' })[t] || (t || '—'); },
    strategy(s) { return ({ smart: 'هوشمند (ترکیبی)', scalping: 'اسکالپ', day: 'معاملات روزانه', swing: 'سوینگ' })[s] || (s || '—'); },
    pair(sym, market) {
      if (!sym) return '—';
      const a = window.Data && Data.info(market, sym);
      if (a) return a.display;
      return sym.endsWith('USDT') ? sym.replace('USDT', '/USDT') : sym;
    },
  };
})();
