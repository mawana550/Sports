/* Screen layout (liquid glass panels + logos) drawn over the video.
   Used by the viewer page (match.html) and the live preview in the admin. */
(function () {
  const CSS = `
  .ovl{position:absolute;inset:0;z-index:4;pointer-events:none;overflow:hidden;container-type:size;transition:opacity .25s ease}
  .ovl.dim{opacity:0}
  .ovl.noglass .ovp.glass{display:none}
  .ovp{position:absolute;overflow:hidden;box-sizing:border-box}
  .ovp.glass{--b:8;--r:20;--sh:1;
    border-radius:calc(var(--r)*.1cqw);
    -webkit-backdrop-filter:blur(calc(var(--b)*.2cqw)) saturate(190%) brightness(1.06) contrast(1.05);
    backdrop-filter:blur(calc(var(--b)*.2cqw)) saturate(190%) brightness(1.06) contrast(1.05);
    box-shadow:inset 0 1px 0 rgba(255,255,255,calc(.55*var(--sh))),inset 0 -1px 0 rgba(255,255,255,calc(.16*var(--sh))),0 -10px 30px rgba(0,0,0,.2)}
  .ovp.glass .blobs,.ovp.glass .sheen{position:absolute;inset:0;opacity:var(--sh)}
  .ovp.glass .blobs{inset:-40% -10%;filter:blur(6px);opacity:calc(.75*var(--sh));
    background:radial-gradient(closest-side,rgba(255,255,255,.32),transparent 70%) 15% 60%/45% 60% no-repeat,
      radial-gradient(closest-side,rgba(140,200,255,.26),transparent 70%) 85% 40%/50% 70% no-repeat,
      radial-gradient(closest-side,rgba(255,255,255,.18),transparent 70%) 55% 80%/60% 55% no-repeat;
    animation:ovDrift 14s ease-in-out infinite alternate}
  .ovp.glass .sheen{mix-blend-mode:screen;background-size:240% 100%;
    background-image:linear-gradient(100deg,transparent 25%,rgba(255,255,255,.10) 42%,rgba(255,255,255,.30) 50%,rgba(255,255,255,.10) 58%,transparent 75%);
    animation:ovSheen 8s linear infinite}
  .ovp.logo img{width:100%;height:100%;object-fit:contain;display:block;pointer-events:none;-webkit-user-drag:none}
  @keyframes ovSheen{from{background-position:200% 0}to{background-position:-100% 0}}
  @keyframes ovDrift{from{transform:translate3d(-2%,1%,0) scale(1)}to{transform:translate3d(2%,-1%,0) scale(1.08)}}
  @media (prefers-reduced-motion:reduce){.ovp.glass .blobs,.ovp.glass .sheen{animation:none}}
  `;
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);

  // what viewers see when a match has no custom layout: the original slim strip along the bottom
  const DEFAULT = { panels: [{ id: 'g0', type: 'glass', x: 0, y: 94, w: 100, h: 6, color: '#ffffff', tint: 0, blur: 8, opacity: 100, radius: 10, shine: 70 }] };
  const clone = o => JSON.parse(JSON.stringify(o));
  const rgba = (hex, a) => {
    const m = /^#([0-9a-f]{6})$/i.exec(hex || ''); const n = m ? parseInt(m[1], 16) : 0xffffff;
    return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  };
  function styleGlass(el, p) {
    const t = rgba(p.color, Math.max(0, Math.min(1, (p.tint || 0) / 100)) * 0.95);
    const sh = Math.max(0, Math.min(1, (p.shine == null ? 70 : p.shine) / 100));
    el.style.setProperty('--b', p.blur == null ? 8 : p.blur);
    el.style.setProperty('--r', p.radius == null ? 20 : p.radius);
    el.style.setProperty('--sh', sh);
    el.style.background = 'linear-gradient(180deg,rgba(255,255,255,' + (.17 * sh) + '),rgba(255,255,255,' + (.04 * sh) + ') 32%,rgba(255,255,255,' + (.09 * sh) + ')),linear-gradient(' + t + ',' + t + ')';
  }
  function render(el, ov, opts) {
    opts = opts || {};
    const o = ov && Array.isArray(ov.panels) ? ov : DEFAULT;
    el.classList.add('ovl');
    el.textContent = '';
    for (const p of o.panels) {
      const d = document.createElement('div');
      d.className = 'ovp ' + (p.type === 'logo' ? 'logo' : 'glass');
      d.dataset.pid = p.id;
      d.style.cssText = 'left:' + p.x + '%;top:' + p.y + '%;width:' + p.w + '%;height:' + p.h + '%;opacity:' + (p.opacity == null ? 100 : p.opacity) / 100;
      if (p.type === 'logo') {
        if (p.src) { const i = document.createElement('img'); i.src = p.src; i.alt = ''; i.draggable = false; d.appendChild(i); }
        else if (opts.edit) { d.textContent = 'LOGO'; d.style.cssText += ';display:grid;place-items:center;border:1px dashed #fff8;color:#fffb;font:700 11px sans-serif'; }
      } else {
        styleGlass(d, p);
        d.innerHTML = '<span class="blobs"></span><span class="sheen"></span>';
      }
      el.appendChild(d);
    }
  }
  // CSS transform that cuts the cropped edges off and zooms the rest to fill (origin must be 0 0)
  function cropTransform(c) {
    if (!c || !(c.t || c.r || c.b || c.l)) return '';
    const t = c.t / 100, r = c.r / 100, b = c.b / 100, l = c.l / 100, sx = 1 / (1 - l - r), sy = 1 / (1 - t - b);
    if (c.stretch) return 'translate(' + (-l * sx * 100) + '%,' + (-t * sy * 100) + '%) scale(' + sx + ',' + sy + ')';
    const k = Math.max(sx, sy), cx = (l + 1 - r) / 2, cy = (t + 1 - b) / 2;   // keep proportions, centre on what is left
    return 'translate(' + (50 - k * cx * 100) + '%,' + (50 - k * cy * 100) + '%) scale(' + k + ')';
  }
  window.Overlay = { render, DEFAULT, clone, cropTransform };
})();
