import katex from 'katex';
import { mathjax } from '@mathjax/src/js/mathjax.js';
import { TeX } from '@mathjax/src/js/input/tex.js';
import { liteAdaptor } from '@mathjax/src/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from '@mathjax/src/js/handlers/html.js';
import { SerializedMmlVisitor } from '@mathjax/src/js/core/MmlTree/SerializedMmlVisitor.js';
import '@mathjax/src/js/input/tex/base/BaseConfiguration.js';
import '@mathjax/src/js/input/tex/ams/AmsConfiguration.js';
import '@mathjax/src/js/input/tex/boldsymbol/BoldsymbolConfiguration.js';
import '@mathjax/src/js/input/tex/cancel/CancelConfiguration.js';
import '@mathjax/src/js/input/tex/color/ColorConfiguration.js';
import '@mathjax/src/js/input/tex/enclose/EncloseConfiguration.js';
import '@mathjax/src/js/input/tex/extpfeil/ExtpfeilConfiguration.js';
import '@mathjax/src/js/input/tex/newcommand/NewcommandConfiguration.js';
import '@mathjax/src/js/input/tex/noundefined/NoUndefinedConfiguration.js';
import '@mathjax/src/js/input/tex/textmacros/TextMacrosConfiguration.js';

/**
 * High-precision LaTeX -> MathML -> Word OMML (ECMA-376) Converter
 *
 * Uses MathJax 4 TeX parser for full AMSmath + UTF-8 Vietnamese support,
 * then walks the MathML AST directly to emit 100% spec-compliant Microsoft Word OMML:
 * - Upright Roman functions (sin, cos, tan, cot, log, ln, lim, max, min, ...)
 * - Native Unicode double-struck sets (ℝ, ℕ, ℤ, ℚ, ℂ, ℙ, ℍ, ...)
 * - Stretchy delimiters <m:d> for cases, systems, matrices, \left...\right, eval bars
 * - Proper column alignments (left for cases/systems, right/left for aligned, center for matrices)
 * - Proper <m:nary> with integrand inside <m:e> and correct subSup vs undOvr limit placement
 * - Proper <m:bar> for \overline / \underline (stretches cleanly over AB, z, ...)
 * - Proper <m:acc> with combining diacritics for \vec, \overrightarrow, \widehat, \widetilde, \dot, \ddot
 * - Proper <m:groupChr> with child <m:pos> for \overbrace / \underbrace
 * - Proper <m:f> with noBar for \binom{n}{k}
 * - Proper <m:borderBox> for \boxed and \cancel / \bcancel / \xcancel
 * - Preserves Vietnamese UTF-8 text and spaces inside \text{...}
 * - Correct OOXML <m:rPr> before <w:rPr> ordering with Cambria Math font
 */

// ---------------------------------------------------------------------------
// 1. MathJax 4 Singleton Engine (TeX -> MmlNode / MathML)
// ---------------------------------------------------------------------------

let mjDoc: any = null;
let mjVisitor: SerializedMmlVisitor | null = null;

function getMathJaxEngine() {
  if (!mjDoc) {
    const adaptor = liteAdaptor();
    RegisterHTMLHandler(adaptor);
    const tex = new TeX({
      packages: [
        'base',
        'ams',
        'boldsymbol',
        'cancel',
        'color',
        'enclose',
        'extpfeil',
        'newcommand',
        'noundefined',
        'textmacros'
      ]
    });
    mjDoc = mathjax.document('', { InputJax: tex });
    mjVisitor = new SerializedMmlVisitor();
  }
  return { doc: mjDoc, visitor: mjVisitor! };
}

// ---------------------------------------------------------------------------
// 2. LaTeX Preprocessing & Normalization (Vietnamese Textbook Conventions)
// ---------------------------------------------------------------------------

/**
 * Normalizes mathematical operators like lim, max, min, inf, sup, sum, prod, bigcup, bigcap
 * so that limits/subscripts are placed directly below/above the operator (\limits),
 * matching standard Vietnamese educational typography (e.g. \lim\limits_{x \to 0}).
 */
export function normalizeMathLimits(code: string): string {
  if (!code) return '';
  return code.replace(
    /(?:\\|(?<=[^a-zA-Z]|^))(lim|max|min|inf|sup|limsup|liminf|sum|prod|bigcup|bigcap)(?!\s*\\limits)\s*([_\^])/g,
    (_, op, sub) => '\\' + op + '\\limits' + sub
  );
}

/**
 * Normalizes comprehensive mathematical code:
 * 1. \limits for lim, sum, max, min, etc.
 * 2. Auto-separates and normalizes Vietnamese condition conjunctions (khi, với, nếu, hoặc) into \text{ word }
 *    e.g. 1khix -> 1 \text{ khi } x, 2khi - 1 -> 2 \text{ khi } - 1
 */
export function normalizeMathCode(code: string): string {
  if (!code) return '';
  let s = normalizeMathLimits(code);

  // 1. Separate condition words stuck to numbers or variables, e.g. 1khix -> 1 \text{ khi } x
  s = s.replace(/(\d+)(khi|với|nếu|hoặc)([a-zA-Z])/g, '$1 \\text{ $2 } $3');
  s = s.replace(/(\d+)(khi|với|nếu|hoặc)\b/g, '$1 \\text{ $2 }');
  s = s.replace(/\b(khi|với|nếu|hoặc)([a-zA-Z])/g, '\\text{ $1 } $2');

  // 2. Convert bare condition words to \text{ word } if not already in \text{...}
  s = s.replace(
    /\\(?:text|mathrm|mathbf|mathit|operatorname)\{[^\}]*\}|(?<!\\)\b(khi|với|nếu|hoặc)\b/g,
    (match, word) => {
      if (!word) return match;
      return `\\text{ ${word} }`;
    }
  );

  // 3. Common Vietnamese LaTeX shorthands
  s = s.replace(/\\hoac\{/g, '\\left[\\begin{aligned}');
  s = s.replace(/\\heva\{/g, '\\left\\{\\begin{aligned}');

  return s;
}

// ---------------------------------------------------------------------------
// 3. XML & Unicode Helpers
// ---------------------------------------------------------------------------

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const DOUBLE_STRUCK_MAP: Record<string, string> = {
  A: '\u{1D538}', B: '\u{1D539}', C: '\u2102', D: '\u{1D53B}', E: '\u{1D53C}',
  F: '\u{1D53D}', G: '\u{1D53E}', H: '\u210D', I: '\u{1D540}', J: '\u{1D541}',
  K: '\u{1D542}', L: '\u{1D543}', M: '\u{1D544}', N: '\u2115', O: '\u{1D546}',
  P: '\u2119', Q: '\u211A', R: '\u211D', S: '\u{1D54A}', T: '\u{1D54B}',
  U: '\u{1D54C}', V: '\u{1D54D}', W: '\u{1D54E}', X: '\u{1D54F}', Y: '\u{1D550}',
  Z: '\u2124',
  '0': '\u{1D7D8}', '1': '\u{1D7D9}', '2': '\u{1D7DA}', '3': '\u{1D7DB}', '4': '\u{1D7DC}',
  '5': '\u{1D7DD}', '6': '\u{1D7DE}', '7': '\u{1D7DF}', '8': '\u{1D7E0}', '9': '\u{1D7E1}'
};

function toDoubleStruck(text: string): string {
  return Array.from(text)
    .map(ch => DOUBLE_STRUCK_MAP[ch] || ch)
    .join('');
}

const NARY_OPERATORS = new Set([
  '\u222B', // ∫
  '\u222C', // ∬
  '\u222D', // ∭
  '\u222E', // ∮
  '\u222F', // ∯
  '\u2230', // ∰
  '\u2211', // ∑
  '\u220F', // ∏
  '\u2210', // ∐
  '\u22C0', // ⋀
  '\u22C1', // ⋁
  '\u22C2', // ⋂
  '\u22C3', // ⋃
  '\u2A00', // ⨀
  '\u2A01', // ⨁
  '\u2A02'  // ⨂
]);

const INTEGRAL_OPERATORS = new Set([
  '\u222B', '\u222C', '\u222D', '\u222E', '\u222F', '\u2230'
]);

const OVERBAR_CHARS = new Set(['\u203E', '\u00AF', '\u2015', '\u2014', '\u2500', '\u0305', '\u0304']);
const UNDERBAR_CHARS = new Set(['_', '\u0332', '\u2015', '\u2014', '\u203E', '\u00AF']);

const ACCENT_MAP: Record<string, string> = {
  '\u2192': '\u20D7', // → -> combining right arrow above
  '\u20D7': '\u20D7',
  '\u2190': '\u20D6', // ← -> combining left arrow above
  '\u20D6': '\u20D6',
  '\u2194': '\u20E1', // ↔ -> combining left right arrow above
  '\u20E1': '\u20E1',
  '^': '\u0302',
  '\u02C6': '\u0302', // ˆ -> combining circumflex
  '\u0302': '\u0302',
  '~': '\u0303',
  '\u02DC': '\u0303', // ˜ -> combining tilde
  '\u0303': '\u0303',
  '\u02D9': '\u0307', // ˙ -> combining dot above
  '.': '\u0307',
  '\u0307': '\u0307',
  '\u00A8': '\u0308', // ¨ -> combining diaeresis
  '\u0308': '\u0308',
  '\u02D8': '\u0306', // ˘ -> combining breve
  '\u0306': '\u0306',
  '\u02C7': '\u030C', // ˇ -> combining caron
  '\u030C': '\u030C',
  '\u00B4': '\u0301', // ´ -> combining acute
  '\u0301': '\u0301',
  '`': '\u0300',      // ` -> combining grave
  '\u0300': '\u0300',
  '\u2322': '\u2322'  // ⌢ -> frown (arc)
};

const RELATION_STOP_CHARS = new Set([
  '=', '<', '>', '\u2264', '\u2265', '\u2260', '\u2248', '\u2261',
  '\u21D2', '\u21D4', '\u2192', '\u2194', ',', ';'
]);

const CAMBRIA_W_RPR = '<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr>';

function makeRun(
  text: string,
  options: { normalText?: boolean; style?: 'p' | 'b' | 'i' | 'bi'; scr?: string } = {}
): string {
  // Strip invisible MathML operators that Word doesn't need
  const cleaned = text.replace(/[\u2061\u2062\u2063\u2064]/g, '');
  if (!cleaned) return '';

  let mRPr = '';
  if (options.normalText) {
    mRPr = '<m:rPr><m:nor/></m:rPr>';
  } else if (options.scr || options.style) {
    let inner = '';
    if (options.scr) inner += `<m:scr m:val="${options.scr}"/>`;
    if (options.style) inner += `<m:sty m:val="${options.style}"/>`;
    mRPr = `<m:rPr>${inner}</m:rPr>`;
  }

  return `<m:r>${mRPr}${CAMBRIA_W_RPR}<m:t xml:space="preserve">${escapeXml(cleaned)}</m:t></m:r>`;
}

function normDelimChar(ch: string): string {
  const s = ch.trim();
  if (!s) return '';
  if (s === '\u2223' || s === '\u2758') return '|';
  if (s === '\u2225' || s === '\u2016') return '\u2016';
  if (s === '\u27E8' || s === '\u2329') return '\u27E8';
  if (s === '\u27E9' || s === '\u232A') return '\u27E9';
  return s;
}

// ---------------------------------------------------------------------------
// 4. Unified Lightweight AST Interface (works with MathJax MmlNode & DOM)
// ---------------------------------------------------------------------------

interface MmlAstNode {
  tag: string;
  attrs: Record<string, string>;
  text: string;
  children: MmlAstNode[];
}

function mjNodeToAst(node: any): MmlAstNode | null {
  if (!node) return null;
  if (node.isKind && node.isKind('text')) {
    return { tag: '#text', attrs: {}, text: node.getText ? node.getText() : '', children: [] };
  }
  let tag = (node.kind || '').toLowerCase();
  if (!tag || tag === 'annotation' || tag === 'annotation-xml') return null;
  if (tag === 'texatom' || tag === 'inferredmrow') tag = 'mrow';

  const attrs: Record<string, string> = {};
  if (node.attributes && typeof node.attributes.getExplicitNames === 'function') {
    for (const name of node.attributes.getExplicitNames()) {
      const val = node.attributes.getExplicit(name);
      if (val !== undefined && val !== null) attrs[name] = String(val);
    }
  }
  // Capture texClass and open/close fence properties from MathJax MmlNode
  if (typeof node.getProperty === 'function') {
    const openProp = node.getProperty('open');
    const closeProp = node.getProperty('close');
    if (openProp !== undefined) attrs['data-mjx-open'] = String(openProp);
    if (closeProp !== undefined) attrs['data-mjx-close'] = String(closeProp);
  }
  const tcVal =
    typeof node.getProperty === 'function' && node.getProperty('texClass') !== undefined
      ? node.getProperty('texClass')
      : typeof node.texClass === 'number'
        ? node.texClass
        : node.properties?.texClass;

  if (typeof tcVal === 'number' && !attrs['data-mjx-texclass']) {
    const tcMap: Record<number, string> = {
      0: 'ORD', 1: 'OP', 2: 'BIN', 3: 'REL', 4: 'OPEN', 5: 'CLOSE', 6: 'PUNCT', 7: 'INNER'
    };
    const tcName = tcMap[tcVal];
    if (tcName) attrs['data-mjx-texclass'] = tcName;
  }

  const children: MmlAstNode[] = [];
  let text = '';
  if (Array.isArray(node.childNodes)) {
    for (const child of node.childNodes) {
      if (child && child.isKind && child.isKind('text')) {
        text += child.getText ? child.getText() : '';
      } else {
        const converted = mjNodeToAst(child);
        if (converted) children.push(converted);
      }
    }
  }

  return { tag, attrs, text, children };
}

function getPlainText(node: MmlAstNode): string {
  if (node.text && node.children.length === 0) return node.text;
  return node.text + node.children.map(getPlainText).join('');
}

function unwrapSingleMrow(node: MmlAstNode): MmlAstNode {
  let cur = node;
  while (cur.tag === 'mrow' && cur.children.length === 1 && !cur.attrs['data-mjx-open'] && !cur.attrs['data-mjx-close']) {
    cur = cur.children[0];
  }
  return cur;
}

function isOpenFence(node: MmlAstNode): boolean {
  if (node.attrs['data-mjx-texclass'] === 'OPEN') {
    const inner = unwrapSingleMrow(node);
    if (inner.tag === 'mo') return true;
  }
  if (node.tag === 'mo') {
    const t = getPlainText(node).trim();
    if (node.attrs['fence'] === 'true' && ['(', '[', '{', '|', '\u2223', '\u2016', '\u2225', '\u27E8', '\u230A', '\u2308', ''].includes(t)) {
      return node.attrs['stretchy'] !== 'false';
    }
  }
  return false;
}

function isCloseFence(node: MmlAstNode): boolean {
  if (node.attrs['data-mjx-texclass'] === 'CLOSE') {
    const inner = unwrapSingleMrow(node);
    if (inner.tag === 'mo') return true;
  }
  if (node.tag === 'mo') {
    const t = getPlainText(node).trim();
    if (node.attrs['fence'] === 'true' && [')', ']', '}', '|', '\u2223', '\u2016', '\u2225', '\u27E9', '\u230B', '\u2309', ''].includes(t)) {
      return node.attrs['stretchy'] !== 'false';
    }
  }
  return false;
}

function isStretchyFencePair(openNode: MmlAstNode, closeNode: MmlAstNode, innerNodes: MmlAstNode[]): boolean {
  // Always use <m:d> if inner contains tall elements (matrix, fraction, nary, radical, sub/sup)
  // OR if either fence is empty (single-sided like \begin{cases}, \left[...\right., \left. F(x) \right|_a^b)
  // OR if either fence explicitly has stretchy="true" or minsize
  const openText = getPlainText(openNode).trim();
  const closeText = getPlainText(closeNode).trim();
  if (!openText || !closeText) return true;
  if (openNode.attrs['stretchy'] === 'true' || closeNode.attrs['stretchy'] === 'true') return true;
  if (openNode.attrs['minsize'] || closeNode.attrs['minsize']) return true;
  if (openNode.tag === 'mrow' || closeNode.tag === 'mrow') return true;

  const hasTall = (nodes: MmlAstNode[]): boolean => {
    for (const n of nodes) {
      if (['mtable', 'mfrac', 'msqrt', 'mroot', 'munder', 'mover', 'munderover'].includes(n.tag)) return true;
      if (n.children.length > 0 && hasTall(n.children)) return true;
    }
    return false;
  };
  return hasTall(innerNodes);
}

function getNaryOpChar(node: MmlAstNode): string | null {
  if (node.tag === 'mo') {
    const t = getPlainText(node).trim();
    if (NARY_OPERATORS.has(t)) return t;
  }
  if (node.tag === 'mrow' && node.children.length === 1) {
    return getNaryOpChar(node.children[0]);
  }
  return null;
}

function isNaryNode(node: MmlAstNode): boolean {
  if (node.tag === 'mo' && NARY_OPERATORS.has(getPlainText(node).trim())) return true;
  if (['msub', 'msup', 'msubsup', 'munder', 'mover', 'munderover'].includes(node.tag) && node.children.length >= 1) {
    return getNaryOpChar(node.children[0]) !== null;
  }
  return false;
}

// ---------------------------------------------------------------------------
// 5. Core AST -> OMML Recursive Compiler
// ---------------------------------------------------------------------------

function convertSequence(nodes: MmlAstNode[]): string {
  let out = '';
  let i = 0;

  while (i < nodes.length) {
    const node = nodes[i];

    // 1. Detect stretchy fence pair (OPEN ... CLOSE) inside a sequence
    if (isOpenFence(node)) {
      let depth = 1;
      let j = i + 1;
      while (j < nodes.length && depth > 0) {
        if (isOpenFence(nodes[j])) depth++;
        else if (isCloseFence(nodes[j])) depth--;
        if (depth === 0) break;
        j++;
      }

      if (j < nodes.length && depth === 0) {
        const closeNode = nodes[j];
        const inner = nodes.slice(i + 1, j);
        if (isStretchyFencePair(node, closeNode, inner)) {
          const beg = normDelimChar(getPlainText(node));
          const end = normDelimChar(getPlainText(closeNode));
          const innerOmml = convertSequence(inner);
          out += `<m:d><m:dPr><m:begChr m:val="${escapeXml(beg)}"/><m:endChr m:val="${escapeXml(end)}"/><m:grow m:val="1"/></m:dPr><m:e>${innerOmml}</m:e></m:d>`;
          i = j + 1;
          continue;
        }
      }
    }

    // 2. Detect n-ary operator (∫, ∑, ∏, ⋃, ⋂) and capture its operand into <m:e>
    if (isNaryNode(node)) {
      const operandNodes: MmlAstNode[] = [];
      let j = i + 1;
      while (j < nodes.length) {
        const next = nodes[j];
        if (next.tag === 'mo') {
          const t = getPlainText(next).trim();
          if (RELATION_STOP_CHARS.has(t)) break;
        }
        // Stop before another top-level n-ary only if we already collected a differential like dx
        operandNodes.push(next);
        j++;
      }
      out += convertNary(node, operandNodes);
      i = j;
      continue;
    }

    out += convertNode(node);
    i++;
  }

  return out;
}

function convertNary(naryNode: MmlAstNode, operandNodes: MmlAstNode[]): string {
  let opChar = '';
  let subNode: MmlAstNode | null = null;
  let supNode: MmlAstNode | null = null;
  let isUnderOver = false;

  if (naryNode.tag === 'mo') {
    opChar = getPlainText(naryNode).trim();
  } else {
    opChar = getNaryOpChar(naryNode.children[0]) || '\u222B';
    if (naryNode.tag === 'msub' || naryNode.tag === 'munder') {
      subNode = naryNode.children[1] || null;
      isUnderOver = naryNode.tag === 'munder';
    } else if (naryNode.tag === 'msup' || naryNode.tag === 'mover') {
      supNode = naryNode.children[1] || null;
      isUnderOver = naryNode.tag === 'mover';
    } else if (naryNode.tag === 'msubsup' || naryNode.tag === 'munderover') {
      subNode = naryNode.children[1] || null;
      supNode = naryNode.children[2] || null;
      isUnderOver = naryNode.tag === 'munderover';
    }
  }

  const limLoc = INTEGRAL_OPERATORS.has(opChar)
    ? 'subSup'
    : (isUnderOver ? 'undOvr' : 'undOvr');
  const subHide = subNode ? '0' : '1';
  const supHide = supNode ? '0' : '1';

  const subOmml = subNode ? convertNode(subNode) : '';
  const supOmml = supNode ? convertNode(supNode) : '';
  const eOmml = operandNodes.length > 0 ? convertSequence(operandNodes) : '';

  return (
    `<m:nary>` +
    `<m:naryPr>` +
    `<m:chr m:val="${escapeXml(opChar)}"/>` +
    `<m:limLoc m:val="${limLoc}"/>` +
    `<m:grow m:val="1"/>` +
    `<m:subHide m:val="${subHide}"/>` +
    `<m:supHide m:val="${supHide}"/>` +
    `</m:naryPr>` +
    `<m:sub>${subOmml}</m:sub>` +
    `<m:sup>${supOmml}</m:sup>` +
    `<m:e>${eOmml}</m:e>` +
    `</m:nary>`
  );
}

function convertNode(node: MmlAstNode): string {
  switch (node.tag) {
    case 'mrow': {
      // MathJax explicitly marks fenced mrows (\begin{cases}, \left...\right, \binom, matrices)
      // with open/close properties on the mrow itself!
      if (
        (node.attrs['data-mjx-open'] !== undefined || node.attrs['data-mjx-close'] !== undefined) &&
        node.children.length >= 2 &&
        isOpenFence(node.children[0]) &&
        isCloseFence(node.children[node.children.length - 1])
      ) {
        const openNode = node.children[0];
        const closeNode = node.children[node.children.length - 1];
        const inner = node.children.slice(1, -1);
        if (isStretchyFencePair(openNode, closeNode, inner)) {
          const beg = normDelimChar(node.attrs['data-mjx-open'] ?? getPlainText(openNode));
          const end = normDelimChar(node.attrs['data-mjx-close'] ?? getPlainText(closeNode));
          const innerOmml = convertSequence(inner);
          return `<m:d><m:dPr><m:begChr m:val="${escapeXml(beg)}"/><m:endChr m:val="${escapeXml(end)}"/><m:grow m:val="1"/></m:dPr><m:e>${innerOmml}</m:e></m:d>`;
        }
      }
      return convertSequence(node.children);
    }

    case 'math':
    case 'semantics':
    case 'mstyle':
    case 'mpadded':
      return convertSequence(node.children);

    case 'mtext': {
      const txt = getPlainText(node);
      if (!txt) return '';
      return makeRun(txt, { normalText: true });
    }

    case 'mspace': {
      const w = parseFloat(node.attrs['width'] || '0');
      if (w >= 1.5) return makeRun('\u2003\u2003', { normalText: true });
      if (w >= 0.8) return makeRun('\u2003', { normalText: true });
      if (w >= 0.25) return makeRun('\u2005', { normalText: true });
      if (w > 0) return makeRun('\u2009', { normalText: true });
      return '';
    }

    case 'mn': {
      const txt = getPlainText(node);
      const mv = node.attrs['mathvariant'];
      const style = mv === 'bold' ? 'b' : 'p';
      return makeRun(txt, { style });
    }

    case 'mo': {
      const txt = getPlainText(node);
      // Skip invisible function application / invisible times
      if (!txt || /^[\u2061\u2062\u2063\u2064]+$/.test(txt)) return '';
      const mv = node.attrs['mathvariant'];
      const style = mv === 'bold' ? 'b' : 'p';
      return makeRun(txt, { style });
    }

    case 'mi': {
      const txt = getPlainText(node);
      if (!txt) return '';
      const mv = node.attrs['mathvariant'];

      if (mv === 'double-struck') {
        return makeRun(toDoubleStruck(txt), { style: 'p' });
      }
      if (mv === 'script') return makeRun(txt, { scr: 'script', style: 'p' });
      if (mv === 'bold-script') return makeRun(txt, { scr: 'script', style: 'b' });
      if (mv === 'fraktur') return makeRun(txt, { scr: 'fraktur', style: 'p' });
      if (mv === 'bold-fraktur') return makeRun(txt, { scr: 'fraktur', style: 'b' });
      if (mv === 'sans-serif') return makeRun(txt, { scr: 'sans-serif', style: 'p' });
      if (mv === 'bold-sans-serif') return makeRun(txt, { scr: 'sans-serif', style: 'b' });
      if (mv === 'monospace') return makeRun(txt, { scr: 'monospace', style: 'p' });
      if (mv === 'normal') return makeRun(txt, { style: 'p' });
      if (mv === 'bold') return makeRun(txt, { style: 'b' });
      if (mv === 'bold-italic') return makeRun(txt, { style: 'bi' });
      if (mv === 'italic') return makeRun(txt, { style: 'i' });

      // MathML spec: multi-character <mi> (sin, cos, tan, log, ln, lim, ...) is ALWAYS upright plain Roman!
      if (Array.from(txt).length > 1) {
        return makeRun(txt, { style: 'p' });
      }
      // Single-character math identifier defaults to italic in Word OMML
      return makeRun(txt);
    }

    case 'mfrac': {
      if (node.children.length < 2) return convertSequence(node.children);
      const lt = (node.attrs['linethickness'] || '').trim();
      const isNoBar = lt === '0' || lt === '0px' || lt === '0em' || lt === '0pt';
      const isSkewed = node.attrs['bevelled'] === 'true';
      const fType = isNoBar ? 'noBar' : (isSkewed ? 'skw' : 'bar');
      const num = convertNode(node.children[0]);
      const den = convertNode(node.children[1]);
      return `<m:f><m:fPr><m:type m:val="${fType}"/></m:fPr><m:num>${num}</m:num><m:den>${den}</m:den></m:f>`;
    }

    case 'msqrt': {
      const inner = convertSequence(node.children);
      return `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${inner}</m:e></m:rad>`;
    }

    case 'mroot': {
      if (node.children.length < 2) return convertSequence(node.children);
      const base = convertNode(node.children[0]);
      const deg = convertNode(node.children[1]);
      return `<m:rad><m:radPr><m:degHide m:val="0"/></m:radPr><m:deg>${deg}</m:deg><m:e>${base}</m:e></m:rad>`;
    }

    case 'msup': {
      if (node.children.length < 2) return convertSequence(node.children);
      if (getNaryOpChar(node.children[0])) return convertNary(node, []);
      const base = convertNode(node.children[0]);
      const sup = convertNode(node.children[1]);
      return `<m:sSup><m:e>${base}</m:e><m:sup>${sup}</m:sup></m:sSup>`;
    }

    case 'msub': {
      if (node.children.length < 2) return convertSequence(node.children);
      if (getNaryOpChar(node.children[0])) return convertNary(node, []);
      const base = convertNode(node.children[0]);
      const sub = convertNode(node.children[1]);
      return `<m:sSub><m:e>${base}</m:e><m:sub>${sub}</m:sub></m:sSub>`;
    }

    case 'msubsup': {
      if (node.children.length < 3) return convertSequence(node.children);
      if (getNaryOpChar(node.children[0])) return convertNary(node, []);
      const base = convertNode(node.children[0]);
      const sub = convertNode(node.children[1]);
      const sup = convertNode(node.children[2]);
      return `<m:sSubSup><m:e>${base}</m:e><m:sub>${sub}</m:sub><m:sup>${sup}</m:sup></m:sSubSup>`;
    }

    case 'mmultiscripts': {
      if (node.children.length === 0) return '';
      const base = convertNode(node.children[0]);
      const mprescriptsIdx = node.children.findIndex(c => c.tag === 'mprescripts');
      if (mprescriptsIdx !== -1) {
        const preSub = node.children[mprescriptsIdx + 1];
        const preSup = node.children[mprescriptsIdx + 2];
        const subXml = preSub && preSub.tag !== 'none' ? convertNode(preSub) : '';
        const supXml = preSup && preSup.tag !== 'none' ? convertNode(preSup) : '';
        return `<m:sPre><m:sub>${subXml}</m:sub><m:sup>${supXml}</m:sup><m:e>${base}</m:e></m:sPre>`;
      }
      const postSub = node.children[1];
      const postSup = node.children[2];
      const subXml = postSub && postSub.tag !== 'none' ? convertNode(postSub) : '';
      const supXml = postSup && postSup.tag !== 'none' ? convertNode(postSup) : '';
      return `<m:sSubSup><m:e>${base}</m:e><m:sub>${subXml}</m:sub><m:sup>${supXml}</m:sup></m:sSubSup>`;
    }

    case 'mover': {
      if (node.children.length < 2) return convertSequence(node.children);
      if (getNaryOpChar(node.children[0])) return convertNary(node, []);
      const baseNode = node.children[0];
      const overNode = node.children[1];
      const overTxt = getPlainText(overNode).trim();
      const baseOmml = convertNode(baseNode);

      // 1. Overbar (\overline{AB}, \bar{z}) -> native stretchy <m:bar>
      if (overNode.tag === 'mo' && OVERBAR_CHARS.has(overTxt)) {
        return `<m:bar><m:barPr><m:pos m:val="top"/></m:barPr><m:e>${baseOmml}</m:e></m:bar>`;
      }
      // 2. Overbrace (\overbrace{...}) -> native <m:groupChr> with child <m:pos>
      if (overNode.tag === 'mo' && overTxt === '\u23DE') {
        return `<m:groupChr><m:groupChrPr><m:chr m:val="\u23DE"/><m:pos m:val="top"/><m:vertJc m:val="bot"/></m:groupChrPr><m:e>${baseOmml}</m:e></m:groupChr>`;
      }
      // 3. Accents (\overrightarrow, \vec, \widehat, \widetilde, \dot, \ddot, ...) -> native <m:acc>
      if (overNode.tag === 'mo' && ACCENT_MAP[overTxt]) {
        return `<m:acc><m:accPr><m:chr m:val="${escapeXml(ACCENT_MAP[overTxt])}"/></m:accPr><m:e>${baseOmml}</m:e></m:acc>`;
      }
      // 4. General upper limit (\xrightarrow{t}, \overset{def}{=}, ...)
      const limOmml = convertNode(overNode);
      return `<m:limUpp><m:e>${baseOmml}</m:e><m:lim>${limOmml}</m:lim></m:limUpp>`;
    }

    case 'munder': {
      if (node.children.length < 2) return convertSequence(node.children);
      if (getNaryOpChar(node.children[0])) return convertNary(node, []);
      const baseNode = node.children[0];
      const underNode = node.children[1];
      const underTxt = getPlainText(underNode).trim();
      const baseOmml = convertNode(baseNode);

      // 1. Underbar (\underline{...}) -> native stretchy <m:bar>
      if (underNode.tag === 'mo' && UNDERBAR_CHARS.has(underTxt)) {
        return `<m:bar><m:barPr><m:pos m:val="bot"/></m:barPr><m:e>${baseOmml}</m:e></m:bar>`;
      }
      // 2. Underbrace (\underbrace{...}) -> native <m:groupChr> with child <m:pos>
      if (underNode.tag === 'mo' && underTxt === '\u23DF') {
        return `<m:groupChr><m:groupChrPr><m:chr m:val="\u23DF"/><m:pos m:val="bot"/><m:vertJc m:val="top"/></m:groupChrPr><m:e>${baseOmml}</m:e></m:groupChr>`;
      }
      // 3. Lower limit (\lim_{x -> 0}, \max_{x \in D}, label under underbrace)
      const limOmml = convertNode(underNode);
      return `<m:limLow><m:e>${baseOmml}</m:e><m:lim>${limOmml}</m:lim></m:limLow>`;
    }

    case 'munderover': {
      if (node.children.length < 3) return convertSequence(node.children);
      if (getNaryOpChar(node.children[0])) return convertNary(node, []);
      const baseOmml = convertNode(node.children[0]);
      const underOmml = convertNode(node.children[1]);
      const overOmml = convertNode(node.children[2]);
      return `<m:limUpp><m:e><m:limLow><m:e>${baseOmml}</m:e><m:lim>${underOmml}</m:lim></m:limLow></m:e><m:lim>${overOmml}</m:lim></m:limUpp>`;
    }

    case 'mfenced': {
      const beg = normDelimChar(node.attrs['open'] ?? '(');
      const end = normDelimChar(node.attrs['close'] ?? ')');
      const seps = (node.attrs['separators'] ?? ',').replace(/\s+/g, '');
      const sepAttr = seps ? `<m:sepChr m:val="${escapeXml(seps[0])}"/>` : '';
      const elements = node.children.map(c => `<m:e>${convertNode(c)}</m:e>`).join('');
      return `<m:d><m:dPr><m:begChr m:val="${escapeXml(beg)}"/><m:endChr m:val="${escapeXml(end)}"/>${sepAttr}<m:grow m:val="1"/></m:dPr>${elements}</m:d>`;
    }

    case 'mtable': {
      const rows = node.children.filter(c => c.tag === 'mtr' || c.tag === 'mlabeledtr');
      if (rows.length === 0) return '';

      let maxCols = 0;
      for (const r of rows) {
        const cells = r.children.filter(c => c.tag === 'mtd');
        if (cells.length > maxCols) maxCols = cells.length;
      }
      if (maxCols === 0) maxCols = 1;

      // Parse columnalign (e.g. "left left" for cases, "right left" for aligned, "center center" for pmatrix)
      const colAligns = (node.attrs['columnalign'] || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean);

      let mcsXml = '';
      for (let c = 0; c < maxCols; c++) {
        const rawAlign = colAligns[c] || colAligns[colAligns.length - 1] || 'center';
        const mcJc = rawAlign === 'left' || rawAlign === 'right' ? rawAlign : 'center';
        mcsXml += `<m:mc><m:mcPr><m:count m:val="1"/><m:mcJc m:val="${mcJc}"/></m:mcPr></m:mc>`;
      }

      let rowsXml = '';
      for (const r of rows) {
        const cells = r.children.filter(c => c.tag === 'mtd');
        let cellsXml = '';
        for (let c = 0; c < maxCols; c++) {
          const cell = cells[c];
          cellsXml += `<m:e>${cell ? convertSequence(cell.children) : ''}</m:e>`;
        }
        rowsXml += `<m:mr>${cellsXml}</m:mr>`;
      }

      return `<m:m><m:mPr><m:baseJc m:val="center"/><m:plcHide m:val="1"/><m:mcs>${mcsXml}</m:mcs></m:mPr>${rowsXml}</m:m>`;
    }

    case 'menclose': {
      const notation = (node.attrs['notation'] || 'box').toLowerCase();
      const inner = convertSequence(node.children);
      const hasUp = notation.includes('updiagonalstrike');
      const hasDown = notation.includes('downdiagonalstrike');
      const hasH = notation.includes('horizontalstrike');
      const hasV = notation.includes('verticalstrike');
      const hasBox = notation.includes('box') || (!hasUp && !hasDown && !hasH && !hasV);

      if (hasBox && !hasUp && !hasDown && !hasH && !hasV) {
        return `<m:borderBox><m:e>${inner}</m:e></m:borderBox>`;
      }

      let props = '';
      if (!hasBox) {
        props += '<m:hideTop m:val="1"/><m:hideBot m:val="1"/><m:hideLeft m:val="1"/><m:hideRight m:val="1"/>';
      }
      if (hasUp) props += '<m:strikeBLTR m:val="1"/>';
      if (hasDown) props += '<m:strikeTLBR m:val="1"/>';
      if (hasH) props += '<m:strikeH m:val="1"/>';
      if (hasV) props += '<m:strikeV m:val="1"/>';

      return `<m:borderBox><m:borderBoxPr>${props}</m:borderBoxPr><m:e>${inner}</m:e></m:borderBox>`;
    }

    case 'mphantom': {
      const inner = convertSequence(node.children);
      return `<m:phant><m:phantPr><m:show m:val="0"/></m:phantPr><m:e>${inner}</m:e></m:phant>`;
    }

    case 'merror': {
      const txt = getPlainText(node);
      return makeRun(txt, { normalText: true });
    }

    default:
      return convertSequence(node.children);
  }
}

// ---------------------------------------------------------------------------
// 6. Public API: latexToMathML & latexToOmml
// ---------------------------------------------------------------------------

/**
 * Converts a LaTeX formula into clean standard MathML using MathJax 4 (with KaTeX fallback)
 */
export function latexToMathML(latex: string): string {
  const normalized = normalizeMathCode(latex);
  try {
    const { doc, visitor } = getMathJaxEngine();
    const mmlNode = doc.convert(normalized, { display: true });
    const rawMathML = visitor.visitTree(mmlNode);
    return rawMathML
      .replace(/\s+data-latex="[^"]*"/g, '')
      .replace(/\s+data-mjx-texclass="[^"]*"/g, '');
  } catch (err) {
    console.warn('[ommlConverter] MathJax MathML fallback to KaTeX:', err);
    const rawMathML = katex.renderToString(normalized, {
      output: 'mathml',
      throwOnError: false
    });
    const cleanMathML = rawMathML
      .replace(/<annotation[^>]*>[\s\S]*?<\/annotation>/gi, '')
      .replace(/<annotation-xml[^>]*>[\s\S]*?<\/annotation-xml>/gi, '');
    const match = cleanMathML.match(/<math[\s\S]*?<\/math>/i);
    return match ? match[0] : rawMathML;
  }
}

/**
 * Converts a LaTeX formula directly into spec-compliant Word OMML (<m:oMath>...</m:oMath>)
 */
export function latexToOmml(latex: string): string {
  const normalized = normalizeMathCode(latex);
  try {
    const { doc } = getMathJaxEngine();
    const mmlNode = doc.convert(normalized, { display: true });
    const ast = mjNodeToAst(mmlNode);
    if (!ast) {
      return `<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${makeRun(latex, { normalText: true })}</m:oMath>`;
    }
    const innerOmml = convertNode(ast);
    return `<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${innerOmml}</m:oMath>`;
  } catch (err) {
    console.error('[ommlConverter] latexToOmml failed, falling back to plain run:', err);
    return `<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${makeRun(latex, { normalText: true })}</m:oMath>`;
  }
}
