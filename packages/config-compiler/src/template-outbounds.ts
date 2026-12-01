import { object, objects, strings } from './json.js';
import { isOutboundReferenceField, type TemplateInspection, type TemplateOutboundReference } from './template-inspection.js';
import { isClientSubnetField, pointer } from './template-jsonc.js';
import { ruleSetSourcePath, type RuleSetOrigins } from './template-rule-sets.js';
import type { Diagnostic, Json, Obj } from './types.js';
import type { TargetPlatform } from './target-platform.js';

export interface TemplateOutboundInputs {
  /** Native sing-box node and complete group definitions, in the caller's combined order. */
  userOutbounds?: readonly Obj[];
  /** Template group tag to additional member tags, in the caller's order. */
  outboundMemberAppends?: Readonly<Record<string, readonly string[]>>;
  /** Required outbound name to explicitly chosen local node or group tag. */
  outboundSelections?: Readonly<Record<string, string>>;
}

export interface TemplateOutboundSelectionPreview {
  name: string;
  selectedTag: string | null;
  references: readonly TemplateOutboundReference[];
}

export interface TemplateOutboundPreview {
  outbounds: readonly Obj[];
  defaultOutbound: string | null;
  requiredOutbounds: readonly TemplateOutboundSelectionPreview[];
}

type Path = (string | number)[];
type Report = (diagnostic: Diagnostic) => void;
export type TemplateResource = { definition: Obj; path: Path };
export type OutboundDependency = { tag: string; path: string; kind: 'member' | 'detour' };

const nonProxyTypes = new Set(['block', 'bridge', 'direct', 'dns', 'openvpn-server']);

function isProxyType(type: Json | undefined): boolean {
  return typeof type === 'string' && !!type && !nonProxyTypes.has(type);
}

function isProxyGroup(type: Json | undefined): boolean {
  return type === 'selector' || type === 'urltest';
}

function visitOutboundFields(
  config: Obj, inactive: ReadonlySet<string>, visit: (owner: Obj, key: string, path: Path) => void, report: Report,
) {
  function walk(value: Json, path: Path, inboundType?: Json) {
    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        const itemPath = [...path, index];
        if (path[1] === 'rules' && inactive.has(pointer(itemPath))) return;
        walk(item, itemPath, path[0] === 'inbounds' && path.length === 1 && object(item) ? item.type : inboundType);
      });
    } else if (object(value)) {
      if (path[0] === 'route' && path[1] === 'rules' && path.length === 3
        && (value.action === undefined || value.action === '' || value.action === 'route') && !Object.hasOwn(value, 'outbound')) {
        visit(value, 'outbound', [...path, 'outbound']);
      }
      for (const [key, item] of Object.entries(value)) {
        const field = [...path, key];
        const dnsServer = path[0] === 'dns' && path[1] === 'servers' && typeof path[2] === 'number';
        if ((path[0] === 'outbounds' || dnsServer) && isClientSubnetField(field)) {
          report({ severity: 'error', code: 'TEMPLATE_FIXED_CLIENT_SUBNET', path: pointer(field),
            message: `${dnsServer ? 'DNS 服务器' : '出站'}不能固定 client_subnet，ECS 网段只能由本次请求提供` });
        }
        if (isOutboundReferenceField(field, value.type, value.action, inboundType)) visit(value, key, field);
        if (Array.isArray(item) || object(item)) walk(item, field, inboundType);
      }
    }
  }
  walk(config, []);
}

function appendMembers(
  outbounds: Json[], groups: TemplateInspection['proxyGroups'], appends: NonNullable<TemplateOutboundInputs['outboundMemberAppends']>,
  report: Report,
) {
  for (const [tag, members] of Object.entries(appends)) {
    if (!members.length) continue;
    const group = groups.find(candidate => candidate.tag === tag);
    if (!group?.appendMembers) {
      report({ severity: 'error', code: 'TEMPLATE_GROUP_APPEND_INVALID', path: pointer(['outboundMemberAppends', tag]),
        message: group ? `模板组 ${JSON.stringify(tag)} 未开放成员追加` : `没有名为 ${JSON.stringify(tag)} 的模板代理组` });
      continue;
    }
    const outbound = outbounds[Number(group.location.path.split('/').at(-1))];
    if (object(outbound) && Array.isArray(outbound.outbounds)) {
      outbound.outbounds = [...new Set([...outbound.outbounds, ...members])];
    }
  }
}

function indexResources(config: Obj, templateOutboundCount: number, ruleSetOrigins: RuleSetOrigins, report: Report) {
  const tags = new Map<string, Path>();
  const outbounds = new Map<string, TemplateResource>();
  const dnsServers = new Map<string, TemplateResource>();
  const dns = object(config.dns) ? config.dns : {};
  const route = object(config.route) ? config.route : {};
  const sections: [Path, Json | undefined][] = [
    [['outbounds'], config.outbounds], [['endpoints'], config.endpoints], [['inbounds'], config.inbounds],
    [['dns', 'servers'], dns.servers], [['route', 'rule_set'], route.rule_set],
    [['http_clients'], config.http_clients], [['services'], config.services],
    [['certificate_providers'], config.certificate_providers], [['network_namespaces'], config.network_namespaces],
  ];
  const indexedSections = new Set(['outbounds', 'endpoints', 'inbounds', 'dns', 'services', 'certificate_providers']);
  for (const [section, entries] of sections) {
    if (!Array.isArray(entries)) continue;
    const outbound = section[0] === 'outbounds' || section[0] === 'endpoints';
    entries.forEach((definition, index) => {
      if (!object(definition)) return;
      const path = [...section, index];
      const resource = { definition, path };
      const tag = typeof definition.tag === 'string' ? definition.tag : '';
      if (section[0] === 'outbounds' && index >= templateOutboundCount) {
        if (!tag.trim()) {
          report({ severity: 'error', code: 'TAG_REQUIRED', path: pointer([...path, 'tag']), message: '用户出站必须有非空的本地 tag' });
        }
        if (!isProxyType(definition.type)) {
          report({ severity: 'error', code: 'USER_OUTBOUND_TYPE_INVALID', path: pointer([...path, 'type']),
            message: '用户出站必须是代理节点或代理组' });
        }
        const port = definition.server_port;
        if (definition.type === 'socks' && port !== undefined
          && (typeof port !== 'number' || !Number.isInteger(port) || port < 0 || port > 65_535)) {
          report({ severity: 'error', code: 'OUTBOUND_SERVER_PORT_INVALID', path: pointer([...path, 'server_port']),
            message: 'SOCKS 节点的 server_port 必须是 0 至 65535 的整数' });
        }
      }
      const effectiveTag = tag || (indexedSections.has(String(section[0])) ? String(index) : '');
      const tagPath = [...path, 'tag'];
      const ruleSetTags = section[1] === 'rule_set' && Array.isArray(definition.tag) ? definition.tag : null;
      (ruleSetTags ?? [effectiveTag]).forEach((localTag, tagIndex) => {
        if (typeof localTag !== 'string' || !localTag) return;
        const nativePath = ruleSetTags ? [...tagPath, tagIndex] : tagPath;
        const location = ruleSetSourcePath(nativePath, ruleSetOrigins) ?? nativePath;
        const first = tags.get(localTag);
        if (first) {
          // Rule-set collisions include the references that kept each declaration.
          if (section[1] === 'rule_set'
            && (first[0] === 'publicRuleSets' || first[0] === 'userInlineRuleSets' || first[0] === 'route' && first[1] === 'rule_set')) return;
          report({ severity: 'error', code: 'TAG_DUPLICATE', path: pointer(location),
            message: `资源 tag ${JSON.stringify(localTag)} 重复，首次出现在 ${pointer(first)}` });
        } else tags.set(localTag, location);
      });
      if (outbound && !outbounds.has(effectiveTag)) outbounds.set(effectiveTag, resource);
      if (section[0] === 'dns' && !dnsServers.has(effectiveTag)) dnsServers.set(effectiveTag, resource);
    });
  }
  return { tags, outbounds, dnsServers };
}

function groupEdges(resource: TemplateResource, report: Report): OutboundDependency[] {
  const { definition, path } = resource;
  const { outbounds, tag, type } = definition;
  if (!isProxyGroup(type)) return [];
  if (outbounds === undefined || Array.isArray(outbounds) && !outbounds.length) {
    report({ severity: 'error', code: 'GROUP_EMPTY', path: pointer([...path, 'outbounds']),
      message: `代理组 ${JSON.stringify(tag ?? path.at(-1))} 至少需要一个成员` });
  }
  if (type === 'selector' && definition.default !== undefined && definition.default !== ''
    && (typeof definition.default !== 'string' || !strings(outbounds).includes(definition.default))) {
    report({ severity: 'error', code: 'GROUP_DEFAULT_INVALID', path: pointer([...path, 'default']),
      message: `代理组 ${JSON.stringify(tag ?? path.at(-1))} 的默认出口必须是该组成员` });
  }
  if (outbounds === undefined) return [];
  if (!Array.isArray(outbounds)) {
    report({ severity: 'error', code: 'REFERENCE_TYPE_INVALID', path: pointer([...path, 'outbounds']),
      message: '代理组成员必须是出站 tag 数组' });
    return [];
  }
  const members: OutboundDependency[] = [];
  for (const [index, member] of outbounds.entries()) {
    const memberPath = pointer([...path, 'outbounds', index]);
    if (typeof member !== 'string' || !member.trim()) {
      report({ severity: 'error', code: 'REFERENCE_TYPE_INVALID', path: memberPath, message: '组成员必须是非空的出站 tag' });
    } else {
      members.push({ tag: member, path: memberPath, kind: 'member' });
    }
  }
  return members;
}

function checkCycles(graph: Map<string, OutboundDependency[]>, report: Report) {
  const active = new Set<string>();
  const checked = new Set<string>();
  function traverse(tag: string) {
    active.add(tag);
    for (const edge of graph.get(tag) ?? []) {
      if (active.has(edge.tag)) {
        const path = [...active];
        report({ severity: 'error', code: 'OUTBOUND_CYCLE', path: edge.path,
          message: `出站依赖循环 ${[...path.slice(path.indexOf(edge.tag)), edge.tag].join(' → ')}` });
      } else if (!checked.has(edge.tag)) traverse(edge.tag);
    }
    active.delete(tag);
    checked.add(tag);
  }
  for (const tag of graph.keys()) {
    if (!checked.has(tag)) traverse(tag);
  }
}

function findDirectPath(
  tag: string, groups: Map<string, OutboundDependency[]>, outbounds: Map<string, TemplateResource>, seen = new Set<string>(),
): string[] | undefined {
  if (seen.has(tag)) return;
  seen.add(tag);
  if (outbounds.get(tag)?.definition.type === 'direct') return [tag];
  for (const member of groups.get(tag) ?? []) {
    const path = findDirectPath(member.tag, groups, outbounds, seen);
    if (path) return [tag, ...path];
  }
}

export function expandOutbounds(
  config: Obj, template: TemplateInspection, { platform, inactiveRules, ruleSetOrigins }: {
    platform: TargetPlatform; inactiveRules: ReadonlySet<string>; ruleSetOrigins: RuleSetOrigins;
  },
  { userOutbounds = [], outboundMemberAppends = {}, outboundSelections = {} }: TemplateOutboundInputs,
  report: Report,
) {
  const templateOutboundCount = Array.isArray(config.outbounds) ? config.outbounds.length : 0;
  if (userOutbounds.length) {
    if (config.outbounds === undefined || Array.isArray(config.outbounds)) {
      config.outbounds = [...(config.outbounds ?? []), ...structuredClone(userOutbounds)];
    } else {
      report({ severity: 'error', code: 'TEMPLATE_OUTBOUNDS_INVALID', path: '/outbounds',
        message: '模板的 outbounds 必须是数组才能追加用户出站' });
    }
  }
  const entries = Array.isArray(config.outbounds) ? config.outbounds : [];
  appendMembers(entries, template.proxyGroups, outboundMemberAppends, report);

  const resources = indexResources(config, templateOutboundCount, ruleSetOrigins, report);
  const { tags, outbounds } = resources;
  const requiredOutbounds: TemplateOutboundSelectionPreview[] = [];
  const bindings = new Map<string, string | null>();
  for (const { name, references } of template.requiredOutbounds) {
    const active = references.filter(({ platforms, location }) =>
      (platforms === null || platforms.includes(platform)) && !inactiveRules.has(location.path.split('/').slice(0, 4).join('/')));
    if (!active.length) continue;
    const selectedTag = Object.hasOwn(outboundSelections, name) ? outboundSelections[name] || null : null;
    requiredOutbounds.push({ name, selectedTag, references: active });
    const type = selectedTag ? outbounds.get(selectedTag)?.definition.type : undefined;
    for (const { location } of active) {
      bindings.set(location.path, selectedTag);
      if (selectedTag === null) {
        report({ severity: 'error', code: 'TEMPLATE_OUTBOUND_REQUIRED', path: location.path,
          message: `必选出口 ${JSON.stringify(name)} 尚未填写` });
      } else if (!isProxyType(type)) {
        report({ severity: 'error', code: 'TEMPLATE_OUTBOUND_SELECTION_INVALID', path: location.path,
          message: `必选出口 ${JSON.stringify(name)} 需要选择存在的代理节点或代理组，当前选择为 ${JSON.stringify(selectedTag)}` });
      }
    }
  }

  function checkReference(tag: string, path: string) {
    if (outbounds.has(tag)) return;
    const other = tags.get(tag);
    report({ severity: 'error', path, code: other ? 'REFERENCE_TYPE_INVALID' : 'REFERENCE_MISSING',
      message: other ? `${JSON.stringify(tag)} 指向 ${pointer(other)}，此处需要出站` : `出站 ${JSON.stringify(tag)} 不存在` });
  }

  const detours = new Map<string, OutboundDependency[]>();
  visitOutboundFields(config, inactiveRules, (owner, key, path) => {
    const location = pointer(ruleSetSourcePath(path, ruleSetOrigins) ?? path);
    const binding = bindings.get(location);
    if (binding === null) return;
    if (binding !== undefined) owner[key] = binding;
    const value = owner[key];
    if (binding === undefined && key !== 'default') {
      if (key === 'outbound' && owner.action !== 'bypass' && (value === undefined || value === '')) {
        report({ severity: 'error', code: 'REFERENCE_MISSING', path: location, message: 'Route 规则需要填写出站 tag' });
      } else if (typeof value !== 'string') {
        report({ severity: 'error', code: 'REFERENCE_TYPE_INVALID', path: location, message: '出站引用必须是字符串 tag' });
      } else if (value) checkReference(value, location);
    }
    // Outbound and endpoint dialer detours can participate in group startup cycles.
    if (key === 'detour' && path.length === 3 && (path[0] === 'outbounds' || path[0] === 'endpoints') && typeof path[1] === 'number'
      && typeof value === 'string' && value) {
      const list = config[path[0]];
      const entry = Array.isArray(list) ? list[path[1]] : undefined;
      const tag = object(entry) && typeof entry.tag === 'string' && entry.tag ? entry.tag : String(path[1]);
      const edges = detours.get(tag) ?? [];
      edges.push({ tag: value, path: location, kind: 'detour' });
      detours.set(tag, edges);
    }
  }, report);

  const groups = new Map<string, OutboundDependency[]>();
  const graph = new Map<string, OutboundDependency[]>();
  for (const [tag, resource] of outbounds) {
    const members = groupEdges(resource, report);
    groups.set(tag, members);
    for (const edge of members) checkReference(edge.tag, edge.path);
    graph.set(tag, [...members, ...(detours.get(tag) ?? [])]);
  }
  checkCycles(graph, report);
  for (const { name, selectedTag, references } of requiredOutbounds) {
    if (!selectedTag || !isProxyGroup(outbounds.get(selectedTag)?.definition.type)) continue;
    const directPath = findDirectPath(selectedTag, groups, outbounds);
    if (directPath) {
      report({ severity: 'warning', code: 'TEMPLATE_OUTBOUND_REACHES_DIRECT', path: references[0].location.path,
        message: `必选出口 ${JSON.stringify(name)} 可通往直连 ${directPath.join(' → ')}` });
    }
  }

  const routeFinal = object(config.route) ? config.route.final : undefined;
  const firstTag = object(entries[0]) ? entries[0].tag || '0' : null;
  const preview: TemplateOutboundPreview = {
    outbounds: structuredClone(objects(config.outbounds)),
    defaultOutbound: typeof routeFinal === 'string' && routeFinal ? routeFinal : typeof firstTag === 'string' ? firstTag : null,
    requiredOutbounds,
  };
  const businessOutboundTags = new Set<string>();
  for (const [tag, { definition, path }] of outbounds) {
    const templateDirect = definition.type === 'direct' && path[0] === 'outbounds' && Number(path[1]) < templateOutboundCount;
    if (isProxyType(definition.type) || templateDirect) businessOutboundTags.add(tag);
  }
  return { preview, resources, outboundDependencies: graph, businessOutboundTags };
}
