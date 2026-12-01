import { findNodeAtLocation, findNodeAtOffset, getNodePath, getNodeValue, type JSONPath, type Node } from 'jsonc-parser';
import { inlineRuleSetTag, isInlineRuleSetType } from './template-inline-rule-sets.js';
import { missingTemplateRuleSets } from './template-rule-sets.js';
import type { Obj } from './types.js';
import { templatePlatformDiagnostics } from './template-platforms.js';
import { isTargetPlatform, type TargetPlatform } from './target-platform.js';
import {
  nativeRuleOption, parseTemplateJsonc, pointer, type TemplateDiagnostic, type TemplateDirective, type TemplateLocation,
} from './template-jsonc.js';

export interface TemplateProxyGroup {
  tag: string | null;
  type: 'selector' | 'urltest';
  appendMembers: boolean;
  location: TemplateLocation;
}

export interface TemplateInlineRuleSet {
  tag: string;
  usage: 'domain' | 'ip';
  location: TemplateLocation;
}

export interface TemplateInlineRuleSetSlot {
  usage: TemplateInlineRuleSet['usage'];
  setIndex: number;
  ruleIndex: number;
}

export interface TemplateRuleInsertion {
  /** Number of template rules preceding the marker, before any platform filtering. */
  index: number;
  location: TemplateLocation;
}

export interface TemplatePlatformRestriction {
  location: TemplateLocation;
  platforms: TargetPlatform[];
}

export interface TemplateOutboundReference {
  location: TemplateLocation;
  /** Effective platforms. Null means unrestricted and an empty list means never active. */
  platforms: TargetPlatform[] | null;
}

export interface TemplateRequiredOutbound {
  name: string;
  status: 'pending';
  references: TemplateOutboundReference[];
}

export interface TemplateInspection {
  versionLine: string;
  /** Null means the template is available on any target platform. */
  platforms: TargetPlatform[] | null;
  proxyGroups: TemplateProxyGroup[];
  inlineRuleSets: TemplateInlineRuleSet[];
  dnsRules: TemplateRuleInsertion | null;
  routeRules: TemplateRuleInsertion | null;
  platformRestrictions: TemplatePlatformRestriction[];
  ecsRules: { evaluate: TemplateLocation; respond: TemplateLocation } | null;
  requiredOutbounds: TemplateRequiredOutbound[];
}

export type TemplateInspectionResult =
  | { ok: true; value: TemplateInspection; diagnostics: TemplateDiagnostic[] }
  | { ok: false; diagnostics: TemplateDiagnostic[] };

function intersectPlatforms(platforms: TargetPlatform[] | null, restricted?: TargetPlatform[]): TargetPlatform[] | null {
  return platforms && restricted ? restricted.filter(platform => platforms.includes(platform)) : restricted ?? platforms;
}

function textProperty(node: Node | undefined, key: string): string | undefined {
  const property = node && findNodeAtLocation(node, [key]);
  return property?.type === 'string' ? property.value : undefined;
}

function groupType(node: Node): TemplateProxyGroup['type'] | undefined {
  const type = textProperty(node, 'type');
  return type === 'selector' || type === 'urltest' ? type : undefined;
}

function insertionArray(target: Node | undefined, offset: number): Node | undefined {
  // A comma or closing bracket belongs to the array rather than an item.
  if (target?.type === 'array' && offset > target.offset) return target;
  if (target?.offset === offset && target.parent?.type === 'array') return target.parent;
}

// Scalar tag references in native configuration, expressed as paths with # for an array item.
// A field named outbound or detour outside these locations has no marker semantics.
const OUTBOUND_REFERENCE_FIELDS = new Set([
  '/certificate_providers/#/http_client/detour',
  '/experimental/clash_api/external_ui_download_detour',
  '/http_clients/#/detour',
  '/inbounds/#/control_dialer/detour',
  '/inbounds/#/realm/http_client/detour',
  '/inbounds/#/tls/certificate_provider/http_client/detour',
  '/inbounds/#/tls/reality/handshake/detour',
  '/inbounds/#/tunnel_dialer/detour',
  '/ntp/detour',
  '/outbounds/#/realm/http_client/detour',
  '/route/final',
  '/route/rule_set/#/download_detour',
  '/route/rule_set/#/http_client/detour',
  '/services/#/dashboard/http_client/detour',
  '/services/#/mesh_with/#/detour',
  '/services/#/mesh_with/detour',
  '/services/#/tls/certificate_provider/http_client/detour',
  '/services/#/tls/reality/handshake/detour',
  '/services/#/verify_client_url/#/detour',
  '/services/#/verify_client_url/detour',
]);

const DNS_SERVERS_WITHOUT_DETOUR = new Set(['fakeip', 'hosts', 'openconnect', 'openvpn', 'resolved', 'tailscale']);
const OUTBOUNDS_WITHOUT_DETOUR = new Set(['block', 'bridge', 'selector', 'urltest']);
const SERVICES_WITHOUT_OUTBOUND_DETOUR = new Set([
  'api', 'derp', 'hysteria-realm', 'oom-killer', 'resolved', 'ssm-api', 'usbip-server',
]);

export function isOutboundReferenceField(
  path: JSONPath, type: unknown, action: unknown, inboundType: unknown,
): boolean {
  if (path.includes('#')) return false;
  const field = pointer(path.map(part => typeof part === 'number' ? '#' : part));
  if (field === '/route/rules/#/outbound') {
    return !action || action === 'route' || action === 'bypass';
  }
  if (field === '/outbounds/#/default') return type === 'selector';
  if (field === '/dns/servers/#/detour') {
    return !DNS_SERVERS_WITHOUT_DETOUR.has(typeof type === 'string' ? type : '');
  }
  if (field === '/outbounds/#/detour') {
    return !OUTBOUNDS_WITHOUT_DETOUR.has(typeof type === 'string' ? type : '');
  }
  if (field === '/endpoints/#/detour') return type !== 'openvpn-server';
  if (field === '/services/#/detour') {
    return !SERVICES_WITHOUT_OUTBOUND_DETOUR.has(typeof type === 'string' ? type : '');
  }
  const namedHandshake = path.length === 5 && path[0] === 'inbounds' && typeof path[1] === 'number'
    && path[2] === 'handshake_for_server_name' && typeof path[3] === 'string' && path[4] === 'detour';
  if (namedHandshake || field === '/inbounds/#/handshake/detour') {
    return inboundType === 'shadowtls';
  }
  return OUTBOUND_REFERENCE_FIELDS.has(field);
}

/** Read a template's declarations and open input positions from native sing-box JSONC. */
export function inspectTemplate(source: string): TemplateInspectionResult {
  const result = readTemplate(source);
  if (!result.ok) return result;
  const diagnostics = templatePlatformDiagnostics(result.ruleArrays, result.value, result.locate);
  for (const diagnostic of missingTemplateRuleSets(getNodeValue(result.root) as Obj)) {
    const path = diagnostic.path.slice(1).split('/').map(part => /^\d+$/.test(part) ? Number(part) : part);
    const node = findNodeAtLocation(result.root, path);
    diagnostics.push({ ...diagnostic, ...result.locate(diagnostic.path, node?.offset ?? result.root.offset) });
  }
  if (diagnostics.some(diagnostic => diagnostic.severity === 'error')) return { ok: false, diagnostics };
  return { ok: true, value: result.value, diagnostics };
}

export function readTemplate(source: string): TemplateInspectionResult &
  ({ ok: true; root: Node; ruleArrays: Record<'dns' | 'route', Node | undefined>;
    locate: (path: string, offset: number) => TemplateLocation;
    inlineRuleSetSlots: ReadonlyMap<string, readonly TemplateInlineRuleSetSlot[]> } | { ok: false }) {
  const { root, directives, diagnostics, locate, error } = parseTemplateJsonc(source);
  if (!root || diagnostics.length) return { ok: false, diagnostics };

  let versionDeclared = false;
  let versionLine: string | undefined;
  let platforms: TargetPlatform[] | null = null;
  function readPlatforms({ name, argument, offset }: TemplateDirective, path: string): TargetPlatform[] {
    if (!/^[^\s,]+(?:(?:\s*,\s*|\s+)[^\s,]+)*$/.test(argument)) {
      error('TEMPLATE_MARKER_ARGUMENT', path, offset, `${name} 需要以空白或逗号分隔的一个或多个平台 ID`);
      return [];
    }
    const declared: TargetPlatform[] = [];
    for (const value of new Set(argument.split(/[\s,]+/))) {
      if (isTargetPlatform(value)) declared.push(value);
      else error('TEMPLATE_MARKER_ARGUMENT', path, offset, `${name} 包含未知平台 ${JSON.stringify(value)}`);
    }
    return declared;
  }
  const claimed = new Map<string, TemplateLocation>();
  function claim(marker: TemplateDirective, path: string, validPosition: boolean, scope = path) {
    if (!marker.standalone || !validPosition) {
      error('TEMPLATE_MARKER_POSITION', path, marker.offset, `${marker.name} 必须独占一行并放在指定位置`);
      return;
    }
    const key = marker.name + ' ' + scope;
    const first = claimed.get(key);
    if (first) {
      error('TEMPLATE_MARKER_DUPLICATE', path, marker.offset, `${marker.name} 在此处最多出现一次`, first);
      return;
    }
    const location = locate(path, marker.offset);
    claimed.set(key, location);
    return location;
  }

  const insertions: Record<'dns' | 'route', TemplateRuleInsertion | null> = { dns: null, route: null };
  const appendableGroups = new Set<Node>();
  const inlineRuleSets: TemplateInlineRuleSet[] = [];
  const inlineRuleSetSlots = new Map<string, TemplateInlineRuleSetSlot[]>();
  const platformRestrictions = new Map<Node, TemplatePlatformRestriction>();
  const ecs = new Map<'evaluate' | 'respond', { rule: Node; location: TemplateLocation }>();
  const outboundReferences: { name: string; owner: Node; location: TemplateLocation }[] = [];
  const outbounds = findNodeAtLocation(root, ['outbounds']);
  const ruleSets = findNodeAtLocation(root, ['route', 'rule_set']);
  const dns = findNodeAtLocation(root, ['dns']);
  const dnsRules = dns && nativeRuleOption(dns, 'rules');
  const routeRules = findNodeAtLocation(root, ['route', 'rules']);
  for (const marker of directives) {
    const { name, argument, offset, nextOffset } = marker;
    if (name === '@sing-box-version' || name === '@template-platforms') {
      if (!claim(marker, '', offset < root.offset)) continue;
      if (name === '@sing-box-version') {
        versionDeclared = true;
        if (/^(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(argument)) versionLine = argument;
        else error('TEMPLATE_MARKER_ARGUMENT', '', offset, `${name} 需要 major.minor 版本线`);
      } else {
        platforms = readPlatforms(marker, '');
      }
      continue;
    }
    const target = findNodeAtOffset(root, nextOffset);
    const targetPath = target ? getNodePath(target) : [];
    const path = pointer(targetPath);
    const isObjectStart = target?.type === 'object' && target.offset === nextOffset;
    const property = target?.parent?.type === 'property' ? target.parent : undefined;
    const owner = property?.parent;
    const isPropertyKey = target !== undefined && target === property?.children?.[0];
    switch (name) {
      case '@user-dns-rules':
      case '@user-route-rules': {
        const section = name === '@user-dns-rules' ? 'dns' : 'route';
        const array = insertionArray(target, nextOffset);
        const location = claim(marker, array ? pointer(getNodePath(array)) : path,
          !!array && array === (section === 'dns' ? dnsRules : routeRules));
        if (!location || !array) break;
        if (argument) {
          error('TEMPLATE_MARKER_ARGUMENT', location.path, offset, `${name} 不接受参数`);
          break;
        }
        const rules = array.children ?? [];
        const followingRule = rules.findIndex(rule => rule.offset > offset);
        const index = followingRule < 0 ? rules.length : followingRule;
        insertions[section] = { index, location };
        break;
      }
      case '@user-outbound-append-members': {
        const valid = !!owner && outbounds?.type === 'array' && owner.parent === outbounds
          && !!groupType(owner) && !!textProperty(owner, 'tag')?.trim()
          && isPropertyKey && target.value === 'outbounds' && property?.children?.[1]?.type === 'array';
        if (!claim(marker, path, valid) || !owner) break;
        if (argument) {
          error('TEMPLATE_MARKER_ARGUMENT', path, offset, `${name} 不接受参数`);
          break;
        }
        appendableGroups.add(owner);
        break;
      }
      case '@user-values': {
        const rules = target?.parent;
        const set = rules?.parent?.parent;
        const kind = set ? findNodeAtLocation(set, ['type']) : undefined;
        const tagNode = set && findNodeAtLocation(set, ['tag']);
        const tag = inlineRuleSetTag(tagNode && getNodeValue(tagNode));
        const setIndex = targetPath[2];
        const ruleIndex = targetPath[4];
        const valid = isObjectStart && rules?.type === 'array'
          && !!set && ruleSets?.type === 'array' && set.parent === ruleSets
          && rules === findNodeAtLocation(set, ['rules'])
          && (!kind || kind.type === 'string' && isInlineRuleSetType(kind.value)) && !!tag;
        if (!set) {
          claim(marker, path, false);
          break;
        }
        const location = claim(marker, path, valid, pointer(getNodePath(set)));
        if (!location || !tag || typeof setIndex !== 'number' || typeof ruleIndex !== 'number') break;
        if (argument !== 'domain' && argument !== 'ip') {
          error('TEMPLATE_MARKER_ARGUMENT', path, offset, `${name} 需要 domain 或 ip`);
          break;
        }
        inlineRuleSets.push({ tag, usage: argument, location });
        const slots = inlineRuleSetSlots.get(tag) ?? [];
        slots.push({ usage: argument, setIndex, ruleIndex });
        inlineRuleSetSlots.set(tag, slots);
        break;
      }
      case '@platforms': {
        const parent = target?.parent;
        const valid = isObjectStart && parent?.type === 'array'
          && (parent === dnsRules || parent === routeRules || parent === ruleSets);
        const location = claim(marker, path, valid);
        if (!location || !target) break;
        platformRestrictions.set(target, { location, platforms: readPlatforms(marker, path) });
        break;
      }
      case '@with-ecs': {
        const action = textProperty(target, 'action');
        const validAction = action === 'evaluate' || action === 'respond';
        const location = claim(marker, path,
          isObjectStart && target.parent?.type === 'array' && target.parent === dnsRules && validAction,
          action);
        if (!location || !target || !validAction) break;
        if (argument) {
          error('TEMPLATE_MARKER_ARGUMENT', path, offset, `${name} 不接受参数`);
          break;
        }
        ecs.set(action, { rule: target, location });
        break;
      }
      case '@require-outbound': {
        const value = property?.children?.[1];
        const inboundType = targetPath[0] === 'inbounds'
          ? textProperty(findNodeAtLocation(root, targetPath.slice(0, 2)), 'type')
          : undefined;
        const valid = isPropertyKey && isOutboundReferenceField(targetPath,
          textProperty(owner, 'type'), textProperty(owner, 'action'), inboundType);
        const location = claim(marker, path, valid);
        if (!location || !owner || !target) break;
        if (argument || value?.type !== 'string' || !value.value.trim()) {
          error('TEMPLATE_MARKER_ARGUMENT', path, offset, `${name} 不接受参数，出口引用字段须为非空字符串`);
          break;
        }
        outboundReferences.push({ name: value.value, owner, location: locate(path, target.offset) });
        break;
      }
    }
  }

  const proxyGroups: TemplateProxyGroup[] = [];
  if (outbounds?.type === 'array') {
    for (const [index, outbound] of (outbounds.children ?? []).entries()) {
      const type = groupType(outbound);
      if (!type) continue;
      const tag = textProperty(outbound, 'tag') || null;
      const appendMembers = appendableGroups.has(outbound);
      const path = `/outbounds/${index}`;
      const members = findNodeAtLocation(outbound, ['outbounds']);
      if (!appendMembers && (!members || members.type === 'array' && !members.children?.length)) {
        error('GROUP_EMPTY', path + '/outbounds', members?.offset ?? outbound.offset,
          `封闭模板代理组 ${JSON.stringify(tag ?? String(index))} 不能为空`);
      }
      proxyGroups.push({ tag, type, appendMembers, location: locate(path, outbound.offset) });
    }
  }

  const evaluate = ecs.get('evaluate');
  const respond = ecs.get('respond');
  const ecsMarker = evaluate ?? respond;
  if (ecsMarker && (!evaluate || !respond)) {
    error('TEMPLATE_ECS_PAIR_INVALID', ecsMarker.location.path, ecsMarker.rule.offset,
      '@with-ecs 必须成对标记二次 evaluate 和对应的 respond');
  } else if (evaluate && respond) {
    const evaluatedTag = textProperty(evaluate.rule, 'tag') || undefined;
    // A logical respond uses the anonymous response. Its sub-rules only match responses.
    const matchField = textProperty(respond.rule, 'type') !== 'logical'
      ? findNodeAtLocation(respond.rule, ['match_response'])
      : undefined;
    const returnedTag = matchField?.type === 'string' ? matchField.value || undefined : undefined;
    if (evaluate.rule.offset >= respond.rule.offset) {
      error('TEMPLATE_ECS_PAIR_INVALID', respond.location.path, respond.rule.offset,
        '@with-ecs 的 respond 必须位于 evaluate 之后');
    } else if (returnedTag !== evaluatedTag) {
      const path = matchField ? respond.location.path + '/match_response' : respond.location.path;
      error('TEMPLATE_ECS_PAIR_INVALID', path, matchField?.offset ?? respond.rule.offset,
        '@with-ecs 的 respond 必须返回已标记的 evaluate 响应');
    } else {
      const pairPlatforms = intersectPlatforms(intersectPlatforms(platforms, platformRestrictions.get(evaluate.rule)?.platforms),
        platformRestrictions.get(respond.rule)?.platforms);
      const replacement = dnsRules?.children?.find(rule => rule.offset > evaluate.rule.offset
        && rule.offset < respond.rule.offset && textProperty(rule, 'action') === 'evaluate'
        && (textProperty(rule, 'tag') || undefined) === evaluatedTag
        && intersectPlatforms(pairPlatforms, platformRestrictions.get(rule)?.platforms)?.length !== 0);
      if (replacement) {
        error('TEMPLATE_ECS_PAIR_INVALID', pointer(getNodePath(replacement)), replacement.offset,
          '@with-ecs 的 evaluate 响应可能在对应的 respond 之前被此规则替换');
      }
    }
  }

  const requiredOutbounds = new Map<string, TemplateRequiredOutbound>();
  for (const { name, owner, location } of outboundReferences) {
    let required = requiredOutbounds.get(name);
    if (!required) {
      required = { name, status: 'pending', references: [] };
      requiredOutbounds.set(name, required);
    }
    // A platform marker can be on the owner or on an enclosing rule-set declaration.
    let ancestor: Node | undefined = owner;
    while (ancestor && !platformRestrictions.has(ancestor)) ancestor = ancestor.parent;
    const restriction = ancestor && platformRestrictions.get(ancestor);
    required.references.push({ location, platforms: intersectPlatforms(platforms, restriction?.platforms) });
  }

  if (!versionDeclared) error('TEMPLATE_VERSION_REQUIRED', '', root.offset, '文件头缺少 @sing-box-version');
  if (diagnostics.length || versionLine === undefined) {
    diagnostics.sort((a, b) => a.line - b.line || a.column - b.column);
    return { ok: false, diagnostics };
  }
  return { ok: true, value: { versionLine, platforms, proxyGroups, inlineRuleSets,
    dnsRules: insertions.dns, routeRules: insertions.route, platformRestrictions: [...platformRestrictions.values()],
    ecsRules: evaluate && respond ? { evaluate: evaluate.location, respond: respond.location } : null,
    requiredOutbounds: [...requiredOutbounds.values()] }, diagnostics, root, locate, inlineRuleSetSlots,
    ruleArrays: { dns: dnsRules, route: routeRules } };
}
