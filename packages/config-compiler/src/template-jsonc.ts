import { createScanner, getNodePath, parseTree, printParseErrorCode, SyntaxKind, type JSONPath, type Node, type ParseError } from 'jsonc-parser';
import type { TargetPlatform } from './target-platform.js';
import type { Diagnostic } from './types.js';

export interface TemplateLocation {
  /** JSON Pointer. The empty pointer locates the top-level object or file header. */
  path: string;
  /** One-based source coordinates. */
  line: number;
  column: number;
}

export interface TemplateDiagnostic extends Diagnostic, TemplateLocation {
  platform?: TargetPlatform;
  /** Earlier occurrence of a duplicate field or marker. */
  first?: TemplateLocation;
}

export interface TemplateDirective {
  name: string;
  argument: string;
  offset: number;
  nextOffset: number;
  standalone: boolean;
}

export function pointer(path: JSONPath): string {
  return path.map((part) => '/' + String(part).replaceAll('~', '~0').replaceAll('/', '~1')).join('');
}

export function nativeOptionName(key: string): string {
  // Of the Unicode equivalents of ASCII letters, lowercasing handles Kelvin sign but leaves long s unchanged.
  return key.toLowerCase().replaceAll('\u017f', 's');
}

export function nativeRuleOption(rule: Node, name: string): Node | undefined {
  if (rule.type !== 'object') return;
  let value: Node | undefined;
  for (const property of rule.children ?? []) {
    const [key, field] = property.children ?? [];
    if (key && nativeOptionName(key.value) === name) value = field;
  }
  return value;
}

export function isClientSubnetField(path: JSONPath): boolean {
  const option = (part: string | number | undefined) => typeof part === 'string' ? nativeOptionName(part) : undefined;
  if (option(path.at(-1)) !== 'client_subnet') return false;
  const section = option(path[0]);
  const collection = option(path[1]);
  if (section === 'dns' && path.length === 2) return true;
  if (path.length === 4 && typeof path[2] === 'number') {
    if (section === 'dns' && (collection === 'rules' || collection === 'servers')) return true;
    if (section === 'route' && collection === 'rules') return true;
  }
  const parent = option(path.at(-2));
  return parent === 'domain_resolver' || parent === 'default_domain_resolver' || parent === 'stun_domain_resolver';
}

export function parseTemplateJsonc(text: string) {
  // Ignore a UTF-8 BOM decoded as the first character, preserving source offsets.
  const source = text.startsWith('\uFEFF') ? ' ' + text.slice(1) : text;
  const lineStarts = [0];
  for (const newline of source.matchAll(/\r\n|\r|\n/g)) {
    lineStarts.push(newline.index + newline[0].length);
  }

  function locate(path: string, offset: number): TemplateLocation {
    let lower = 0;
    let upper = lineStarts.length;
    while (upper - lower > 1) {
      const middle = Math.floor((lower + upper) / 2);
      if (lineStarts[middle] <= offset) lower = middle;
      else upper = middle;
    }
    return { path, line: lower + 1, column: offset - lineStarts[lower] + 1 };
  }

  const diagnostics: TemplateDiagnostic[] = [];
  function error(code: string, path: string, offset: number, message: string, first?: TemplateLocation) {
    diagnostics.push({ severity: 'error', code, ...locate(path, offset), message, ...(first && { first }) });
  }

  const parseErrors: ParseError[] = [];
  let root: Node | undefined;
  try {
    root = parseTree(source, parseErrors, { allowTrailingComma: true });
  } catch (cause) {
    if (!(cause instanceof RangeError)) throw cause;
    error('TEMPLATE_JSONC_INVALID', '', 0, 'JSONC 嵌套过深，无法读取模板');
  }
  for (const { error: code, offset } of parseErrors) {
    error('TEMPLATE_JSONC_INVALID', '', offset, `JSONC 语法错误（${printParseErrorCode(code)}）`);
  }
  if (!diagnostics.length && root?.type !== 'object') {
    error('TEMPLATE_ROOT_INVALID', '', root?.offset ?? 0, '配置模板必须是 JSONC 对象');
  }

  const directives: TemplateDirective[] = [];
  if (!diagnostics.length) {
    const scanner = createScanner(source);
    let pending: TemplateDirective[] = [];
    for (let token = scanner.scan(); ; token = scanner.scan()) {
      const offset = scanner.getTokenOffset();
      if (token === SyntaxKind.LineCommentTrivia) {
        const comment = source.slice(offset + 2, offset + scanner.getTokenLength()).trim();
        const match = /^(@[^\s]+)(?:\s+(.*))?$/.exec(comment);
        if (match) {
          const { column } = locate('', offset);
          pending.push({ name: match[1], argument: match[2] ?? '', offset, nextOffset: -1,
            standalone: !source.slice(offset - column + 1, offset).trim() });
        }
        continue;
      }
      if (token === SyntaxKind.Trivia || token === SyntaxKind.LineBreakTrivia || token === SyntaxKind.BlockCommentTrivia) {
        continue;
      }
      for (const directive of pending) {
        directive.nextOffset = offset;
        directives.push(directive);
      }
      pending = [];
      if (token === SyntaxKind.EOF) break;
    }
  }
  if (root && !diagnostics.length) {
    const pending = [root];
    while (pending.length) {
      const node = pending.pop()!;
      if (node.type === 'array') {
        for (const child of node.children ?? []) pending.push(child);
      } else if (node.type === 'object') {
        const firstOffsets = new Map<string, number>();
        for (const property of node.children ?? []) {
          const [key, value] = property.children ?? [];
          if (!key || !value) continue;
          const first = firstOffsets.get(key.value);
          if (first === undefined) {
            firstOffsets.set(key.value, key.offset);
          } else {
            const path = pointer(getNodePath(key));
            const original = locate(path, first);
            error('TEMPLATE_FIELD_DUPLICATE', path, key.offset,
              `字段 ${JSON.stringify(key.value)} 在同一对象中重复，首次出现在第 ${original.line} 行`, original);
          }
          if (nativeOptionName(key.value) === 'client_subnet') {
            const path = getNodePath(key);
            if (isClientSubnetField(path)) {
              error('TEMPLATE_FIXED_CLIENT_SUBNET', pointer(path), key.offset,
                '模板不能固定 client_subnet，请使用 @with-ecs 由本次请求提供网段');
            }
          }
          pending.push(value);
        }
      } else if (node.type === 'number' && !Number.isFinite(node.value)) {
        error('TEMPLATE_JSONC_INVALID', pointer(getNodePath(node)), node.offset, '数值超出 JSON 可表示范围');
      }
    }
    diagnostics.sort((a, b) => a.line - b.line || a.column - b.column);
  }
  return { root, directives, diagnostics, locate, error };
}
