// Small viewer for the design files. It fills {{values}} and runs the buttons. Not part of the product.
class DCLogic {
  constructor(p) { this.props = p || {}; this.state = {}; }
  setState(o) { Object.assign(this.state, o); this._draw(); }
}
function showDesign(Component) {
  const tpl = document.getElementById('screen'), root = document.getElementById('root');
  const c = new Component({});
  const get = (path, scope) => path === 'true' ? true : path === 'false' ? false :
    path.split('.').reduce((v, k) => (v == null ? v : v[k]), scope);
  const one = /^\s*\{\{\s*([\w.$]+)\s*\}\}\s*$/, all = /\{\{\s*([\w.$]+)\s*\}\}/g;
  const fill = (s, scope) => s.replace(all, (_, p) => { const v = get(p, scope); return v == null ? '' : v; });
  function build(node, scope, out) {
    if (node.nodeType === 3) { out.append(fill(node.data, scope)); return; }
    if (node.nodeType !== 1) return;
    const tag = node.localName;
    if (tag === 'sc-for') {
      const as = node.getAttribute('as');
      get(node.getAttribute('list').match(one)[1], scope).forEach((item) =>
        node.childNodes.forEach((n) => build(n, { ...scope, [as]: item }, out)));
      return;
    }
    if (tag === 'sc-if') {
      if (get(node.getAttribute('value').match(one)[1], scope)) node.childNodes.forEach((n) => build(n, scope, out));
      return;
    }
    const el = node.cloneNode(false);
    for (const a of [...el.attributes]) {
      const m = a.value.match(one);
      if (a.name === 'onclick' && m) { el.removeAttribute('onclick'); el.addEventListener('click', get(m[1], scope)); }
      else if (a.name === 'disabled' && m) { if (!get(m[1], scope)) el.removeAttribute('disabled'); }
      else if (a.value.includes('{{')) el.setAttribute(a.name, fill(a.value, scope));
    }
    node.childNodes.forEach((n) => build(n, scope, el));
    out.append(el);
  }
  c._draw = () => { const f = document.createDocumentFragment(), v = c.renderVals(); tpl.content.childNodes.forEach((n) => build(n, v, f)); root.replaceChildren(f); };
  c._draw();
}
