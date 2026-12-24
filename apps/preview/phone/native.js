// Android's own question box, "open with" and "share", which a browser does not have.
const el = (tag, css, text) => { const e = document.createElement(tag); e.style.cssText = css; if (text) e.textContent = text; return e; };
const FONT = 'Figtree_600SemiBold,Figtree,system-ui,sans-serif';
const Alert = {
  alert(title, message, buttons, options) {
    const back = el('div', 'position:fixed;inset:0;z-index:9999;background:rgba(6,10,26,.5);display:grid;place-items:center;padding:24px');
    const box = el('div', `background:#fff;color:#0C1330;border-radius:24px;padding:22px;width:100%;max-width:340px;font:500 16px/1.45 ${FONT}`);
    box.setAttribute('role', 'alertdialog'); box.setAttribute('aria-label', title);
    box.append(el('div', 'font-size:19px;font-weight:800;margin-bottom:6px', title));
    if (message) box.append(el('div', 'color:#5A6078', message));
    const row = el('div', 'display:flex;flex-wrap:wrap;gap:10px;margin-top:20px;justify-content:flex-end');
    for (const b of buttons?.length ? buttons : [{ text: 'OK' }]) {
      const quiet = b.style === 'cancel', red = b.style === 'destructive';
      const btn = el('button', `border:0;border-radius:999px;padding:12px 18px;cursor:pointer;font:700 15px ${FONT};background:${quiet ? '#EEF1FA' : red ? '#B5341A' : '#1746FF'};color:${quiet ? '#0C1330' : '#fff'}`, b.text ?? 'OK');
      btn.onclick = () => { back.remove(); b.onPress?.(); };
      row.append(btn);
    }
    box.append(row); back.append(box); document.body.append(back);
    if (options?.cancelable) back.onclick = (e) => { if (e.target === back) { back.remove(); options.onDismiss?.(); } };
  },
};
const Linking = {
  openURL: async (url) => { window.open(url, '_blank', 'noopener'); }, canOpenURL: async () => true, openSettings: async () => {},
  getInitialURL: async () => window.location.href, addEventListener: () => ({ remove() {} }), removeEventListener: () => {},
};
const Share = { share: async ({ title, message }) => { window.preview.save(`${title ?? 'report'}.csv`, new Blob([message], { type: 'text/csv' })); return { action: 'sharedAction' }; }, sharedAction: 'sharedAction', dismissedAction: 'dismissedAction' };
module.exports = { Alert, Linking, Share };
