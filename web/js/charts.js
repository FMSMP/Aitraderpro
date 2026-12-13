/* AI Trader Pro — canvas charts: candlestick (with overlays + volume), line, sparkline */
window.Charts = (function () {
  const GREEN = getComputedStyle(document.documentElement).getPropertyValue('--up') || '#22c55e';
  const RED = getComputedStyle(document.documentElement).getPropertyValue('--down') || '#ef4444';

  function setup(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(10, rect.width), h = Math.max(10, rect.height);
    canvas.width = w * dpr; canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  function fmtNum(v) {
    const abs = Math.abs(v);
    if (abs >= 10000) return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
    if (abs >= 100) return v.toLocaleString('en-US', { maximumFractionDigits: 1 });
    if (abs >= 1) return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return v.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 5 });
  }

  function candle(canvas, candles, opts) {
    opts = opts || {};
    const { ctx, w, h } = setup(canvas);
    ctx.clearRect(0, 0, w, h);
    if (!candles || candles.length < 2) return;

    const css = getComputedStyle(document.documentElement);
    const gridCol = (css.getPropertyValue('--grid') || '#1e2637').trim();
    const textCol = (css.getPropertyValue('--text-dim') || '#8c97a8').trim();

    let minV = Infinity, maxV = -Infinity;
    candles.forEach(c => { minV = Math.min(minV, c.l); maxV = Math.max(maxV, c.h); });
    (opts.overlays || []).forEach(o => o.values.forEach(v => {
      if (v != null) { minV = Math.min(minV, v); maxV = Math.max(maxV, v); }
    }));
    if (opts.last != null) { minV = Math.min(minV, opts.last); maxV = Math.max(maxV, opts.last); }
    const range = (maxV - minV) || 1;

    const padTop = 16, volH = opts.volume === false ? 0 : h * 0.16;
    const padBottom = volH > 0 ? volH + 18 : 16;
    const chartH = h - padTop - padBottom;
    const y = v => padTop + (maxV - v) / range * chartH;

    // grid + labels
    ctx.font = '10px Vazirmatn, sans-serif';
    ctx.fillStyle = textCol; ctx.strokeStyle = gridCol;
    for (let i = 0; i <= 4; i++) {
      const v = minV + range * i / 4;
      const yy = Math.round(y(v)) + 0.5;
      ctx.globalAlpha = 0.45; ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(w, yy); ctx.stroke(); ctx.globalAlpha = 1;
      const txt = fmtNum(v);
      ctx.fillText(txt, w - ctx.measureText(txt).width - 3, Math.min(h - 2, Math.max(9, yy - 3)));
    }

    const n = candles.length;
    const step = w / n;
    const bodyW = Math.max(1.5, step * 0.62);
    const maxVol = Math.max(...candles.map(c => c.v || 0)) || 1;

    candles.forEach((c, i) => {
      const x = step * (i + 0.5);
      const col = c.c >= c.o ? GREEN : RED;
      ctx.strokeStyle = col; ctx.fillStyle = col;
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(x, y(c.h)); ctx.lineTo(x, y(c.l)); ctx.stroke();
      const top = y(Math.max(c.o, c.c)), bh = Math.max(1.2, Math.abs(y(c.o) - y(c.c)));
      ctx.fillRect(x - bodyW / 2, top, bodyW, bh);
      if (volH > 0) {
        const vh = ((c.v || 0) / maxVol) * volH;
        ctx.globalAlpha = 0.45;
        ctx.fillRect(x - bodyW / 2, h - 16 - vh, bodyW, vh);
        ctx.globalAlpha = 1;
      }
    });

    (opts.overlays || []).forEach(o => {
      ctx.strokeStyle = o.color; ctx.lineWidth = 1.8; ctx.beginPath();
      let started = false;
      o.values.forEach((v, i) => {
        if (v == null || i >= n) { started = false; return; }
        const px = step * (i + 0.5), py = y(v);
        if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py);
      });
      ctx.stroke();
    });

    if (opts.last != null) {
      const yy = Math.round(y(opts.last)) + 0.5;
      ctx.strokeStyle = '#f5b841'; ctx.setLineDash([7, 5]); ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(w, yy); ctx.stroke();
      ctx.setLineDash([]);
      const txt = fmtNum(opts.last);
      const tw = ctx.measureText(txt).width;
      ctx.fillStyle = '#f5b841'; ctx.fillRect(2, yy - 9, tw + 10, 16);
      ctx.fillStyle = '#101828'; ctx.fillText(txt, 7, yy + 3);
    }
  }

  function line(canvas, values, opts) {
    opts = opts || {};
    const { ctx, w, h } = setup(canvas);
    ctx.clearRect(0, 0, w, h);
    if (!values || values.length < 2) return;
    const css = getComputedStyle(document.documentElement);
    const gridCol = (css.getPropertyValue('--grid') || '#1e2637').trim();
    const textCol = (css.getPropertyValue('--text-dim') || '#8c97a8').trim();

    let minV = Math.min(...values), maxV = Math.max(...values);
    if (opts.baseline != null) { minV = Math.min(minV, opts.baseline); maxV = Math.max(maxV, opts.baseline); }
    const range = (maxV - minV) || 1;
    const pad = 14;
    const y = v => pad + (maxV - v) / range * (h - pad * 2);

    ctx.font = '10px Vazirmatn, sans-serif';
    ctx.fillStyle = textCol; ctx.strokeStyle = gridCol;
    if (opts.baseline != null) {
      const yy = Math.round(y(opts.baseline)) + 0.5;
      ctx.setLineDash([5, 5]); ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(w, yy); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.fillText(fmtNum(maxV), 3, 10);
    ctx.fillText(fmtNum(minV), 3, h - 3);

    const col = opts.color || (values[values.length - 1] >= (opts.baseline != null ? opts.baseline : values[0]) ? GREEN : RED);
    ctx.beginPath();
    values.forEach((v, i) => {
      const x = w * i / (values.length - 1);
      if (i === 0) ctx.moveTo(x, y(v)); else ctx.lineTo(x, y(v));
    });
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, col + '4d'); g.addColorStop(1, col + '05');
    ctx.save();
    ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath();
    ctx.fillStyle = g; ctx.fill();
    ctx.restore();
    ctx.beginPath();
    values.forEach((v, i) => {
      const x = w * i / (values.length - 1);
      if (i === 0) ctx.moveTo(x, y(v)); else ctx.lineTo(x, y(v));
    });
    ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke();
  }

  function spark(canvas, values, colorOverride) {
    const { ctx, w, h } = setup(canvas);
    ctx.clearRect(0, 0, w, h);
    if (!values || values.length < 2) return;
    const minV = Math.min(...values), maxV = Math.max(...values);
    const range = (maxV - minV) || 1;
    const col = colorOverride || (values[values.length - 1] >= values[0] ? GREEN : RED);
    ctx.beginPath();
    values.forEach((v, i) => {
      const x = w * i / (values.length - 1);
      const y = h - 2 - (v - minV) / range * (h - 4);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.stroke();
  }

  // re-draw charts on resize
  window.addEventListener('resize', () => {
    document.querySelectorAll('canvas[data-redraw]').forEach(cv => {
      try { (window.__chartRedrawRegistry__[cv.dataset.redraw] || (() => {}))(); } catch (_) {}
    });
  });
  window.__chartRedrawRegistry__ = {};
  function register(key, fn) {
    window.__chartRedrawRegistry__[key] = fn;
    return key;
  }

  return { candle, line, spark, register, GREEN, RED };
})();
