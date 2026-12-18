import { escapeHtml } from './mock.js';

/**
 * The demo helper: a panel beside a mock partner page (SwissPass login, Stripe payment) that types demo values into
 * the page's form. It is drawn apart from the page on purpose (own colour, hatched background, dashed edge, its own
 * label) and is closed by default: a small "Demo helper" button opens it, ✕ or Esc closes it. It never submits on its
 * own unless the visitor ticks the box. It lives only on the mock pages, never in Plaza's shop or admin (Cyprien 16.12).
 */
export interface HelperOption {
  /** Two letters or a sign, shown in the round badge. */
  badge: string;
  title: string;
  meta: string;
  /** Form field name → value typed into the page's form. */
  fill: Record<string, string>;
  /** Optional name passed to the page's `demo-helper:filled` event (e.g. to open a section first). */
  kind?: string;
}

export interface HelperText {
  open: string; close: string; tag: string; title: string; intro: string; fill: string; auto: string; foot?: string; group?: string;
}

/** The helper's HTML; `formId` is the form it fills, `groups` its options (the second group gets the `group` heading). */
export function demoHelper(o: { formId: string; text: HelperText; groups: HelperOption[][] }): string {
  const t = o.text;
  const opt = (x: HelperOption) => `<div class="dh-opt"><span class="dh-av" aria-hidden="true">${escapeHtml(x.badge)}</span><b>${escapeHtml(x.title)}</b>
    <button type="button" class="dh-fill" data-fill="${escapeHtml(JSON.stringify(x.fill))}"${x.kind ? ` data-kind="${escapeHtml(x.kind)}"` : ''} aria-label="${escapeHtml(`${t.fill}: ${x.title}`)}">${escapeHtml(t.fill)}</button>
    <span class="dh-meta">${escapeHtml(x.meta)}</span></div>`;
  const groups = o.groups.filter((g) => g.length).map((g, i) => `${i > 0 && t.group ? `<div class="dh-sub">${escapeHtml(t.group)}</div>` : ''}${g.map(opt).join('')}`).join('');
  return `<button type="button" class="dh-chip" id="dh-chip" aria-controls="dh-panel" aria-expanded="false">▲ ${escapeHtml(t.open)}</button>
<aside class="dh" id="dh-panel" aria-label="${escapeHtml(t.tag)}" data-form="${escapeHtml(o.formId)}" hidden>
  <div class="dh-top"><span class="dh-tag">▲ ${escapeHtml(t.tag)}</span><button type="button" class="dh-close" id="dh-close">✕ ${escapeHtml(t.close)}</button></div>
  <h2>${escapeHtml(t.title)}</h2>
  <p>${escapeHtml(t.intro)}</p>
  ${groups}
  <label class="dh-auto"><input type="checkbox" id="dh-auto"> ${escapeHtml(t.auto)}</label>
  ${t.foot ? `<p class="dh-foot">${escapeHtml(t.foot)}</p>` : ''}
</aside>`;
}

export const DEMO_HELPER_CSS = `
:root{--demo:#7c2d92;--demo-ink:#3b1047;--demo-tint:#f7effa;--demo-line:#b77ccc}
.dh{position:fixed;top:0;right:0;bottom:0;width:320px;z-index:50;overflow:auto;border-left:3px dashed var(--demo-line);
  background:repeating-linear-gradient(135deg,var(--demo-tint) 0 14px,#fbf6fd 14px 28px);padding:20px 18px;display:flex;flex-direction:column;gap:12px;
  color:var(--demo-ink);font:400 14px/20px var(--font-sans);box-shadow:-8px 0 24px rgba(60,16,71,.12)}
.dh[hidden]{display:none}
.dh-top{display:flex;align-items:center;gap:8px}
.dh-tag{display:inline-flex;background:var(--demo);color:#fff;font:700 11px/16px var(--font-sans);letter-spacing:.8px;text-transform:uppercase;padding:3px 8px;border-radius:4px}
.dh-close{margin-left:auto;display:inline-flex;align-items:center;gap:4px;min-height:32px;padding:0 10px;border:1px solid var(--demo-line);border-radius:6px;background:#fff;color:var(--demo);font:600 13px var(--font-sans);cursor:pointer}
.dh-close:hover{background:var(--demo-tint)}
.dh h2{margin:0;font:700 15px var(--font-sans)}
.dh p{margin:0;font-size:12.5px;line-height:18px}
.dh-opt{display:grid;grid-template-columns:36px 1fr auto;gap:2px 10px;align-items:center;background:#fff;border:1px solid var(--demo-line);border-radius:8px;padding:10px}
.dh-av{grid-row:span 2;width:36px;height:36px;border-radius:50%;background:var(--demo-tint);color:var(--demo);display:grid;place-items:center;font:700 14px var(--font-sans)}
.dh-opt b{font-size:14px;min-width:0}
.dh-meta{font-size:12px;color:#5b3a66;min-width:0}
.dh-fill{grid-row:1 / span 2;grid-column:3;background:var(--demo);color:#fff;border:0;border-radius:6px;padding:7px 12px;font:600 13px var(--font-sans);cursor:pointer}
.dh-fill:hover{background:var(--demo-ink)}
.dh-sub{font:600 11px/16px var(--font-sans);letter-spacing:.6px;text-transform:uppercase;color:#7a5a85;margin-top:4px}
.dh-auto{display:flex;gap:6px;align-items:center;font-size:12.5px}
.dh-foot{color:#7a5a85}
.dh-chip{position:fixed;right:16px;bottom:16px;z-index:49;background:var(--demo);color:#fff;border:2px dashed #fff;outline:2px solid var(--demo);border-radius:999px;padding:9px 14px;font:700 13px var(--font-sans);cursor:pointer;box-shadow:0 4px 14px rgba(60,16,71,.3)}
.dh-chip[hidden]{display:none}
@media (min-width:721px){body.dh-open{padding-right:320px}}
.dh-filled{background:var(--demo-tint)!important;box-shadow:0 0 0 3px var(--demo-line)!important;transition:box-shadow .3s,background .3s}
@media (max-width:720px){body{padding-bottom:72px}.dh{top:auto;left:0;width:auto;max-height:78vh;border-left:0;border-top:3px dashed var(--demo-line);border-radius:14px 14px 0 0;box-shadow:0 -8px 24px rgba(60,16,71,.18)}}
`;

/** Opens and closes the panel and types an option's values into the form; the page can listen to `demo-helper:filled`. */
export const DEMO_HELPER_JS = `(function(){
  var panel=document.getElementById('dh-panel'),chip=document.getElementById('dh-chip');if(!panel||!chip)return;
  var form=document.getElementById(panel.dataset.form);
  function open(){panel.hidden=false;document.body.classList.add('dh-open');chip.hidden=true;chip.setAttribute('aria-expanded','true');var b=panel.querySelector('.dh-fill');if(b)b.focus()}
  function close(){panel.hidden=true;document.body.classList.remove('dh-open');chip.hidden=false;chip.setAttribute('aria-expanded','false');chip.focus()}
  chip.addEventListener('click',open);
  document.getElementById('dh-close').addEventListener('click',close);
  document.addEventListener('keydown',function(e){if(e.key==='Escape'&&!panel.hidden)close()});
  panel.addEventListener('click',function(e){
    var b=e.target.closest&&e.target.closest('.dh-fill');if(!b||!form)return;
    var values=JSON.parse(b.dataset.fill||'{}');
    form.dispatchEvent(new CustomEvent('demo-helper:before',{detail:{kind:b.dataset.kind||''}}));
    Object.keys(values).forEach(function(k){var el=form.querySelector('[name="'+k+'"]');if(!el)return;el.value=values[k];
      el.dispatchEvent(new Event('input',{bubbles:true}));el.classList.add('dh-filled');setTimeout(function(){el.classList.remove('dh-filled')},1400)});
    form.dispatchEvent(new CustomEvent('demo-helper:filled',{detail:{kind:b.dataset.kind||''}}));
    if(window.matchMedia('(max-width:720px)').matches)close();
    if(document.getElementById('dh-auto').checked)setTimeout(function(){form.requestSubmit(form.querySelector('[data-dh-submit]')||undefined)},600);
  });
})();`;

/** The helper's open/close words, by language (SwissPass and Stripe pages). */
export const HELPER_CHROME: Record<'en' | 'de' | 'fr' | 'it', { open: string; close: string; tag: string; fill: string }> = {
  en: { open: 'Demo helper', close: 'Close', tag: 'Demo helper', fill: 'Fill' },
  de: { open: 'Demo-Helfer', close: 'Schliessen', tag: 'Demo-Helfer', fill: 'Ausfüllen' },
  fr: { open: 'Aide de démo', close: 'Fermer', tag: 'Aide de démo', fill: 'Remplir' },
  it: { open: 'Aiuto demo', close: 'Chiudi', tag: 'Aiuto demo', fill: 'Compila' },
};
