import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ENAMAD_FOOTER = fileURLToPath(new URL('../src/components/layout/SiteFooter.tsx', import.meta.url));
const PAYMENT_DOCUMENT = fileURLToPath(new URL('../src/server/android-payment-start.ts', import.meta.url));
const PAYMENT_RETURN = fileURLToPath(new URL('../src/server/android-payment-return.ts', import.meta.url));
const ROBOTS_FILE = fileURLToPath(new URL('../public/robots.txt', import.meta.url));
const SITEMAP_FILE = fileURLToPath(new URL('../public/sitemap.xml', import.meta.url));
const LEGAL_TXT = /(?:^|\/)(OFL\.txt|LICEN[CS]E.*|NOTICE.*|COPYING.*)$/i;

// A vocabulary identifier is permitted only as the value of its metadata field.
// Identical URLs in JSX src, CSS, fetch() or unrelated values remain inspected.
function isSchemaIdentifier(node) {
  const context = /^https?:\/\/schema\.org$/.test(node.text);
  const availability = /^https:\/\/schema\.org\/(?:InStock|OutOfStock)$/.test(node.text);
  if (!context && !availability) return false;
  let expression = node;
  while (expression.parent) {
    const parent = expression.parent;
    if (ts.isParenthesizedExpression(parent)) {
      expression = parent;
    } else if (availability && ts.isConditionalExpression(parent) && (parent.whenTrue === expression || parent.whenFalse === expression)) {
      expression = parent;
    } else if (ts.isPropertyAssignment(parent) && parent.initializer === expression) {
      const name = parent.name.getText().replace(/^['"]|['"]$/g, '');
      return context ? name === '@context' : name === 'availability';
    } else if (availability && ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && parent.right === expression) {
      return ts.isIdentifier(parent.left) && parent.left.text === 'availability';
    } else if (availability && ts.isVariableDeclaration(parent) && parent.initializer === expression) {
      return ts.isIdentifier(parent.name) && parent.name.text === 'availability';
    } else return false;
  }
  return false;
}


// ProductGroup variation identifiers are metadata, never downloaded resources.
// Only the exact schema.org template returned directly by a variesBy.map callback
// is exempt; fetch/JSX/other properties retain the normal asset checks.
function isVariantVocabulary(node) {
  if (!ts.isTemplateExpression(node) || node.head.text !== 'https://schema.org/' || node.templateSpans.length !== 1 || node.templateSpans[0].literal.text !== '') return false;
  let expression = node;
  if (ts.isConditionalExpression(expression.parent) && (expression.parent.whenTrue === expression || expression.parent.whenFalse === expression)) expression = expression.parent;
  const arrow = expression.parent;
  if (!ts.isArrowFunction(arrow) || arrow.body !== expression) return false;
  const call = arrow.parent;
  if (!ts.isCallExpression(call) || call.arguments[0] !== arrow || !ts.isPropertyAccessExpression(call.expression) || call.expression.name.text !== 'map') return false;
  const property = call.parent;
  return ts.isPropertyAssignment(property) && property.initializer === call && property.name.getText().replace(/^['"]|['"]$/g, '') === 'variesBy';
}

// The existing operator-approved eNAMAD exception supports a typed, owner-managed
// id/code query. Exempt only these two exact JSX attribute templates in the
// footer; arbitrary strings, hosts, paths, suffixes, scripts and fetches fail.
function isApprovedSealTemplate(file, node) {
  if (file !== ENAMAD_FOOTER || !ts.isTemplateExpression(node) || node.templateSpans.length !== 1 ||
      node.templateSpans[0].literal.text !== '' || !ts.isIdentifier(node.templateSpans[0].expression) ||
      node.templateSpans[0].expression.text !== 'sealQuery') return false;
  const expression = node.parent;
  if (!ts.isJsxExpression(expression) || !ts.isJsxAttribute(expression.parent)) return false;
  const attr = expression.parent;
  const element = attr.parent.parent;
  if (!ts.isJsxOpeningElement(element) && !ts.isJsxSelfClosingElement(element)) return false;
  return (element.tagName.getText() === 'a' && attr.name.getText() === 'href' && node.head.text === 'https://trustseal.enamad.ir/?') ||
    (element.tagName.getText() === 'img' && attr.name.getText() === 'src' && node.head.text === 'https://trustseal.enamad.ir/logo.aspx?');
}

function removeExemptIdentifiers(file, content) {
  const kind = /\.[jt]sx$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, kind);
  const ranges = [];
  function visit(node) {
    if ((ts.isStringLiteral(node) && isSchemaIdentifier(node)) || isVariantVocabulary(node) || isApprovedSealTemplate(file, node)) ranges.push([node.getStart(source), node.end]);
    ts.forEachChild(node, visit);
  }
  visit(source);
  let result = content;
  for (const [start, end] of ranges.reverse()) result = result.slice(0, start) + '""' + result.slice(end);
  return result;
}

export function contentToInspect(file, content) {
  if (LEGAL_TXT.test(file)) return '';
  let result = content.replace(/xmlns(?::\w+)?="(?:https?:\/\/[^"]*)"/g, '');
  if (/\.[cm]?[jt]sx?$/.test(file)) result = removeExemptIdentifiers(file, result);
  if (/\.html$/.test(file)) {
    // Valid inline JSON-LD is a data block, not an executable/resource request.
    // Preserve the opening tag so an external src attribute still fails policy.
    result = result.replace(/(<script\b[^>]*\btype\s*=\s*['"]application\/ld\+json['"][^>]*>)([\s\S]*?)(<\/script>)/gi, (block, open, data, close) => {
      try { JSON.parse(data); return open + close; } catch { return block; }
    });
  }
  // Ignore exactly one guard and one user-activated anchor assignment in
  // this document. The same URLs in fetch, src, CSS or other files still fail.
  if (file === PAYMENT_DOCUMENT) {
    result = result
      .replace(/^  if \(match && location[.]origin === 'https:\/\/iraniyaragh[.]com'\) \{$/m, '')
      .replace(/^        link[.]href = 'https:\/\/payment[.]zarinpal[.]com\/pg\/StartPay\/' \+ authority$/m, '');
  }
  // A fixed first-party fallback URL is navigation, not a loaded asset.
  // Match only the exact statement in the payment-return document.
  if (file === PAYMENT_RETURN) {
    result = result.replace(/^  const retryUrl = id === null \? null : new URL\('https:\/\/iraniyaragh[.]com\/app\/payment-return'\)$/m, '');
  }
  // Search-discovery declarations point to the canonical site, never an asset.
  // Keep these exceptions scoped to the two shipped files and their exact host.
  if (file === ROBOTS_FILE) result = result.replace(/^Sitemap:\s*https:\/\/iraniyaragh\.com\/sitemap\.xml\s*$/gm, '');
  if (file === SITEMAP_FILE) result = result.replace(/<loc>https:\/\/iraniyaragh\.com\/[^<\s]*<\/loc>/g, '');
  return result;
}
