// Small viewer for the design screens. It is not product code.
// Each screen keeps its markup in <script id="screen"> and its sample behaviour in class Component.
(() => {
  const SVG = 'http://www.w3.org/2000/svg';
  class DCLogic {
    constructor() { this.props = {}; }
    setState(change) { this.state = { ...this.state, ...change }; draw(); }
    renderVals() { return {}; }
  }
  window.DCLogic = DCLogic;
  let logic, template;
  const look = (path, scope) => {
    const p = path.trim();
    if (p === 'true') return true;
    if (p === 'false') return false;
    return p.split('.').reduce((v, k) => (v == null ? undefined : v[k]), scope);
  };
  const fill = (text, scope) => {
    const whole = text.match(/^\s*\{\{([^}]+)\}\}\s*$/);
    if (whole) return look(whole[1], scope);
    return text.replace(/\{\{([^}]+)\}\}/g, (_, p) => look(p, scope) ?? '');
  };
  function build(node, scope, into, svg) {
    if (node.nodeType === 3) {
      into.append(node.data.includes('{{') ? node.data.replace(/\{\{([^}]+)\}\}/g, (_, p) => look(p, scope) ?? '') : node.data);
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.localName;
    if (tag === 'sc-if') {
      if (fill(node.getAttribute('value'), scope)) for (const c of node.childNodes) build(c, scope, into, svg);
      return;
    }
    if (tag === 'sc-for') {
      for (const item of fill(node.getAttribute('list'), scope) || []) for (const c of node.childNodes) build(c, { ...scope, [node.getAttribute('as')]: item }, into, svg);
      return;
    }
    const inSvg = svg || tag === 'svg';
    const el = inSvg ? document.createElementNS(SVG, tag) : document.createElement(tag);
    for (const { name, value } of node.attributes) {
      const v = value.includes('{{') ? fill(value, scope) : value;
      if (/^on[A-Z]/.test(name)) { if (v) el.addEventListener(name.slice(2).toLowerCase(), v); }
      else if (name === 'checked') el.checked = !!v;
      else if (name === 'value' && tag === 'input') el.value = v ?? '';
      else if (v === undefined || v === null || (v === false && !name.startsWith('aria-'))) continue;
      else el.setAttribute(name, v);
    }
    for (const c of node.childNodes) build(c, scope, el, inSvg);
    into.append(el);
  }
  const controls = () => [...document.querySelectorAll('#root button, #root input, #root a')];
  function draw() {
    const root = document.getElementById('root');
    const at = controls().indexOf(document.activeElement);
    const caret = document.activeElement?.type === 'search' ? document.activeElement.selectionStart : null;
    const next = document.createElement('div');
    const vals = logic.renderVals();
    for (const c of template.childNodes) build(c, vals, next, false);
    root.replaceChildren(...next.childNodes);
    const again = controls()[at];
    if (again) { again.focus({ preventScroll: true }); if (caret !== null && again.type === 'search') again.setSelectionRange(caret, caret); }
  }
  window.showScreen = (Component) => {
    const xml = new DOMParser().parseFromString(document.getElementById('screen').textContent, 'application/xhtml+xml');
    if (xml.querySelector('parsererror')) throw new Error(xml.querySelector('parsererror').textContent);
    template = xml.documentElement;
    logic = new Component();
    logic.state = logic.state || {};
    draw();
  };
})();
