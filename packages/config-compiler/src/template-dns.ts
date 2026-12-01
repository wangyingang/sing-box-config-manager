import ipaddr from 'ipaddr.js';
import { getNodePath, type Node } from 'jsonc-parser';
import { isJson, object } from './json.js';
import type { TemplateRulePreview } from './template-expansion.js';
import { isOutboundReferenceField } from './template-inspection.js';
import { nativeRuleOption, pointer } from './template-jsonc.js';
import type { expandOutbounds, TemplateResource } from './template-outbounds.js';
import type { Diagnostic, Json, Obj } from './types.js';

type Report = (diagnostic: Diagnostic) => void;
type DependencyTarget = { to: TemplateResource; path: string; tag: string };
type ResolveDependency = DependencyTarget & { kind: 'resolve'; subject?: string };
type OutboundLink = DependencyTarget & { kind: 'detour' | 'member' };
type Dependency = ResolveDependency | OutboundLink;
type DependencyGraph = Map<TemplateResource, Dependency[]>;

const remoteDnsTypes = new Set(['udp', 'tcp', 'tls', 'https', 'quic', 'h3']);
const dnsEndpointTypes = new Map([
  ['openconnect', 'openconnect'],
  ['openvpn', 'openvpn-client'],
  ['tailscale', 'tailscale'],
]);

export function appendDnsServers(config: Obj, servers: readonly Obj[] = [], report: Report) {
  if (!servers.length) return;
  if (config.dns === undefined) config.dns = {};
  if (!object(config.dns) || (config.dns.servers !== undefined && !Array.isArray(config.dns.servers))) {
    report({ severity: 'error', code: 'TEMPLATE_DNS_SERVERS_INVALID', path: object(config.dns) ? '/dns/servers' : '/dns',
      message: '追加用户 DNS 服务器需要对象形式的 dns 和数组形式的 servers' });
    return;
  }

  const templateServers = config.dns.servers ?? [];
  const appended = servers.map((server, index) => {
    const path = `/dns/servers/${templateServers.length + index}`;
    if (!object(server) || !isJson(server)) {
      report({ severity: 'error', code: 'USER_DNS_SERVER_INVALID', path, message: '用户 DNS 服务器需要可序列化的 JSON 对象' });
      // Retain the index of later definitions in diagnostics.
      return null;
    }
    if (typeof server.tag !== 'string' || !server.tag.trim()) {
      report({ severity: 'error', code: 'TAG_REQUIRED', path: `${path}/tag`,
        message: '用户 DNS 服务器必须有非空的本地 tag' });
    }
    if (typeof server.type === 'string' && remoteDnsTypes.has(server.type)) {
      if (server.server === undefined || typeof server.server === 'string' && !server.server.trim()) {
        report({ severity: 'error', code: 'DNS_SERVER_ADDRESS_REQUIRED', path: `${path}/server`,
          message: '远程 DNS 服务器需要填写地址' });
      } else if (serverIsDomain(server.server) && !server.detour && !resolver(server.domain_resolver, `${path}/domain_resolver`)) {
        report({ severity: 'error', code: 'DNS_RESOLVER_REQUIRED', path: `${path}/domain_resolver`,
          message: '远程 DNS 服务器使用域名且未指定出站时，需要显式选择解析该域名的 DNS 服务器' });
      }
    }
    return structuredClone(server);
  });
  config.dns.servers = [...templateServers, ...appended];
  return {
    firstUserServer: templateServers.length,
    preserveImplicitDefault: templateServers.length === 0 && (config.dns.final === undefined || config.dns.final === ''),
  };
}

export function validateUserDnsEndpoints(
  config: Obj, firstUserServer: number, { tags, outbounds }: ReturnType<typeof expandOutbounds>['resources'], report: Report,
) {
  const dns = config.dns;
  if (!object(dns) || !Array.isArray(dns.servers)) return;
  for (let index = firstUserServer; index < dns.servers.length; index++) {
    const server = dns.servers[index];
    if (!object(server) || typeof server.type !== 'string') continue;
    const expectedType = dnsEndpointTypes.get(server.type);
    if (!expectedType) continue;

    const path = `/dns/servers/${index}/endpoint`;
    const tag = server.endpoint;
    if (tag === undefined || tag === '') {
      report({ severity: 'error', code: 'REFERENCE_MISSING', path,
        message: `需要填写 ${expectedType} endpoint 的 tag` });
    } else if (typeof tag !== 'string') {
      report({ severity: 'error', code: 'REFERENCE_TYPE_INVALID', path, message: 'endpoint 引用必须是字符串 tag' });
    } else {
      const target = outbounds.get(tag);
      if (target?.path[0] === 'endpoints' && target.definition.type === expectedType) continue;
      const other = tags.get(tag);
      const name = JSON.stringify(tag);
      report({ severity: 'error', code: other ? 'REFERENCE_TYPE_INVALID' : 'REFERENCE_MISSING', path,
        message: other ? `${name} 指向 ${pointer(other)}，此处需要 ${expectedType} endpoint` : `endpoint ${name} 不存在` });
    }
  }
}

export function preserveImplicitDnsDefault(config: Obj, { tags, dnsServers }: ReturnType<typeof expandOutbounds>['resources']) {
  const dns = config.dns;
  if (!object(dns) || !Array.isArray(dns.servers)) return;
  // Adding a first server would replace the built-in local transport as the default.
  let tag = 'local';
  for (let suffix = 1; tags.has(tag); suffix++) tag = `local-${suffix}`;
  const definition = { type: 'local', tag };
  const path = ['dns', 'servers', dns.servers.length];
  dns.servers.push(definition);
  dns.final = tag;
  tags.set(tag, [...path, 'tag']);
  dnsServers.set(tag, { definition, path });
}

function serverIsDomain(server: Json | undefined): boolean {
  return typeof server === 'string' && server !== ''
    && !ipaddr.IPv4.isValidFourPartDecimal(server) && !ipaddr.IPv6.isValid(server);
}

function resolver(value: Json | undefined, path: string) {
  const tag = object(value) ? value.server : value;
  return typeof tag === 'string' && tag ? { tag, path: object(value) ? `${path}/server` : path } : undefined;
}

export function validateDnsDependencies(
  config: Obj, { resources, outboundDependencies }: ReturnType<typeof expandOutbounds>,
  preview: Record<'dns' | 'route', TemplateRulePreview[]>, templateRules: Partial<Record<'dns' | 'route', Node>>, report: Report,
) {
  const { dnsServers, outbounds, tags } = resources;
  function findServer(tag: string, path: string) {
    const server = dnsServers.get(tag);
    if (!server) {
      const other = tags.get(tag);
      report({ severity: 'error', path, code: other ? 'REFERENCE_TYPE_INVALID' : 'REFERENCE_MISSING',
        message: other ? `${JSON.stringify(tag)} 指向 ${pointer(other)}，此处需要 DNS 服务器` : `DNS 服务器 ${JSON.stringify(tag)} 不存在` });
    }
    return server;
  }

  const dns = object(config.dns) ? config.dns : {};
  const route = object(config.route) ? config.route : {};
  if (typeof dns.final === 'string' && dns.final) findServer(dns.final, '/dns/final');
  const defaultResolver = resolver(route.default_domain_resolver, '/route/default_domain_resolver');
  const defaultServer = defaultResolver && findServer(defaultResolver.tag, defaultResolver.path);
  for (const { action, source } of [...preview.dns, ...preview.route]) {
    if (source.kind !== 'template') continue;
    const dnsRule = source.location.path.startsWith('/dns/');
    const referencesServer = dnsRule ? action.action === 'route' || action.action === 'evaluate' : action.action === 'resolve';
    if (referencesServer && typeof action.server === 'string' && action.server) {
      const index = Number(source.location.path.split('/').at(-1));
      const rule = templateRules[dnsRule ? 'dns' : 'route']?.children?.[index];
      const server = rule && nativeRuleOption(rule, 'server');
      findServer(action.server, server ? pointer(getNodePath(server)) : `${source.location.path}/server`);
    }
  }

  const graph: DependencyGraph = new Map();
  const directResolvers = new Map<TemplateResource, ResolveDependency>();
  const unresolvedDetours: { link: OutboundLink; subject: string }[] = [];
  for (const [tag, outbound] of outbounds) {
    const dependencies: Dependency[] = [];
    graph.set(outbound, dependencies);
    const { definition, path } = outbound;
    const hasDialer = isOutboundReferenceField([...path, 'detour'], definition.type, undefined, undefined);
    const ownResolver = hasDialer && resolver(definition.domain_resolver, pointer([...path, 'domain_resolver']));
    const ownServer = ownResolver && findServer(ownResolver.tag, ownResolver.path);
    const hostname = hasDialer && serverIsDomain(definition.server);
    if (hasDialer && (definition.type === 'direct' || hostname)) {
      // A detour can pass the domain upstream. Only an explicit local resolver resolves it on this dialer.
      const configured = ownResolver || (!definition.detour && defaultResolver) || undefined;
      const server = ownResolver ? ownServer : defaultServer;
      let dependency: ResolveDependency | undefined;
      if (configured && server) dependency = { ...configured, to: server, kind: 'resolve' };
      if (!configured && !definition.detour && dnsServers.size === 1) {
        for (const [tag, to] of dnsServers) {
          dependency = { tag, to, kind: 'resolve', path: pointer([...path, 'server']) };
        }
      }
      if (dependency) {
        if (definition.type === 'direct') directResolvers.set(outbound, dependency);
        else dependencies.push(dependency);
      }
    }
    for (const edge of outboundDependencies.get(tag) ?? []) {
      const to = outbounds.get(edge.tag);
      if (!to) continue;
      const link = { ...edge, to };
      dependencies.push(link);
      if (edge.kind === 'detour' && hostname && !ownResolver) {
        unresolvedDetours.push({ link, subject: tag });
      }
    }
  }
  const startup: DependencyGraph = new Map();
  for (const [serverTag, server] of dnsServers) {
    const dependencies: Dependency[] = [];
    graph.set(server, dependencies);
    const { definition, path } = server;
    const hasDialer = isOutboundReferenceField([...path, 'detour'], definition.type, undefined, undefined);
    const configured = hasDialer && resolver(definition.domain_resolver, pointer([...path, 'domain_resolver']));
    const remote = typeof definition.type === 'string' && remoteDnsTypes.has(definition.type);
    if (configured) {
      const to = findServer(configured.tag, configured.path);
      if (to) {
        const dependency: Dependency = { ...configured, to, kind: 'resolve' };
        // DNS startup orders declared resolvers even when the transport uses an IP address.
        startup.set(server, [dependency]);
        if (remote && serverIsDomain(definition.server)) dependencies.push(dependency);
      }
    }
    const tag = definition.detour;
    if (remote && typeof tag === 'string' && tag) {
      const to = outbounds.get(tag);
      if (!to) continue;
      const link: OutboundLink = { tag, to, kind: 'detour', path: pointer([...path, 'detour']) };
      dependencies.push(link);
      if (!configured && serverIsDomain(definition.server)) {
        unresolvedDetours.push({ link, subject: `${serverTag} 的服务器域名` });
      }
    }
  }
  visitCycles(startup, cycle => {
    const path = [...cycle.map(({ from }) => resourceTag(from)), resourceTag(cycle[0].from)].join(' → ');
    report({ severity: 'error', code: 'DNS_DEPENDENCY_CYCLE', path: cycle[0].edge.path,
      message: `DNS 服务器启动依赖循环：${path}` });
  });
  const contextualGroups = new Set<TemplateResource['path']>();
  if (unresolvedDetours.length && directResolvers.size) {
    const withDirectResolver = resourcesReachingDirectResolver(graph, directResolvers.keys());
    for (const { link, subject } of unresolvedDetours) {
      link.to = forwardDomain(link.to, subject, graph, directResolvers, withDirectResolver, contextualGroups);
    }
  }
  const reported = new Set<string>();
  visitRuntimeCycles(graph, contextualGroups, cycle => reportRuntimeCycle(cycle, diagnostic => {
    const key = JSON.stringify([diagnostic.path, diagnostic.message]);
    if (!reported.has(key)) {
      reported.add(key);
      report(diagnostic);
    }
  }));
}

function resourcesReachingDirectResolver(
  graph: DependencyGraph, directOutbounds: Iterable<TemplateResource>,
) {
  const parents = new Map<TemplateResource, TemplateResource[]>();
  for (const [group, edges] of graph) {
    for (const edge of edges) {
      if (edge.kind !== 'member') continue;
      const groups = parents.get(edge.to) ?? [];
      groups.push(group);
      parents.set(edge.to, groups);
    }
  }
  const reachable = new Set(directOutbounds);
  for (const resource of reachable) {
    for (const parent of parents.get(resource) ?? []) reachable.add(parent);
  }
  return reachable;
}

function forwardDomain(
  outbound: TemplateResource, subject: string, graph: DependencyGraph,
  directResolvers: Map<TemplateResource, ResolveDependency>, withDirectResolver: Set<TemplateResource>,
  contextualGroups: Set<TemplateResource['path']>,
) {
  // Groups forward the destination unchanged. Only a direct member needs its DNS hostname;
  // a proxy dials its own server, so its existing dependencies already apply.
  const forwarded = new Map<TemplateResource, TemplateResource>();
  function forward(resource: TemplateResource): TemplateResource {
    if (!withDirectResolver.has(resource)) return resource;
    const previous = forwarded.get(resource);
    if (previous) return previous;
    const resolve = directResolvers.get(resource);
    const members = graph.get(resource)?.filter(edge => edge.kind === 'member') ?? [];
    if (members.length) contextualGroups.add(resource.path);

    const destination = { ...resource };
    forwarded.set(resource, destination);
    graph.set(destination, resolve
      ? [{ ...resolve, subject }]
      : members.map(edge => ({ ...edge, to: forward(edge.to) })));
    return destination;
  }
  return forward(outbound);
}

function resourceTag({ definition, path }: TemplateResource) {
  return definition.tag || path.at(-1);
}

type Step = { from: TemplateResource; edge: Dependency };

function reportRuntimeCycle(cycle: Step[], report: Report) {
  // Lead with the resolver that prevents a proxy from connecting.
  const pivot = cycle.findIndex(({ from, edge }) => edge.kind === 'resolve' && from.path[0] !== 'dns');
  if (pivot === -1) return;
  const ordered = [...cycle.slice(pivot), ...cycle.slice(0, pivot)];
  const { from, edge: resolver } = ordered[0];
  if (resolver.kind !== 'resolve') return;
  const selections = new Map<string, string>();
  for (const { from, edge } of ordered) {
    if (edge.kind !== 'member') continue;
    selections.set(String(resourceTag(from)), edge.tag);
  }
  const choices = [...selections].map(([group, member]) => `代理组 ${group} 选择成员 ${member}`);
  const steps = ordered.flatMap(({ from, edge }, index) => edge.kind === 'resolve'
    ? [...(index === 0 ? [] : [`解析 ${edge.subject ?? resourceTag(from)}`]), `查询 ${edge.tag}`]
    : [`经 ${edge.tag} 发送`]);
  const subject = resolver.subject ?? resourceTag(from);
  const description = [`解析 ${subject}`, ...steps, `再次需要解析 ${subject}`].join(' → ');
  report({ severity: 'error', code: 'DNS_DEPENDENCY_CYCLE', path: resolver.path,
    message: `DNS 依赖循环${choices.length ? `（${choices.join('，')}时）` : ''}：${description}` });
}

function visitRuntimeCycles(
  graph: DependencyGraph, contextualGroups: ReadonlySet<TemplateResource['path']>, onCycle: (cycle: Step[]) => void,
) {
  if (!contextualGroups.size) {
    visitCycles(graph, onCycle);
    return;
  }

  // Selections on paths entering a component cannot constrain the existence of a cycle inside it.
  for (const component of cyclicComponents(graph)) {
    const members = new Set(component);
    const internal: DependencyGraph = new Map();
    const seen = new Set<TemplateResource['path']>();
    const repeated = new Set<TemplateResource['path']>();
    for (const resource of component) {
      internal.set(resource, (graph.get(resource) ?? []).filter(edge => members.has(edge.to)));
      if (!contextualGroups.has(resource.path)) continue;
      if (seen.has(resource.path)) repeated.add(resource.path);
      seen.add(resource.path);
    }
    visitCycles(internal, onCycle, repeated);
  }
}

function cyclicComponents(graph: DependencyGraph): TemplateResource[][] {
  const components: TemplateResource[][] = [];
  const visited = new Set<TemplateResource>();
  const active = new Map<TemplateResource, number>();
  const stack: TemplateResource[] = [];

  // Tarjan's algorithm finds strongly connected components before enumerating group selections.
  function visit(from: TemplateResource): number {
    const index = visited.size;
    visited.add(from);
    active.set(from, index);
    stack.push(from);

    let low = index;
    for (const { to } of graph.get(from) ?? []) {
      const reachable = visited.has(to) ? active.get(to) : visit(to);
      if (reachable !== undefined) low = Math.min(low, reachable);
    }
    if (low === index) {
      const component = stack.splice(stack.lastIndexOf(from));
      for (const resource of component) active.delete(resource);
      if (component.length > 1 || graph.get(from)?.some(edge => edge.to === from)) components.push(component);
    }
    return low;
  }

  for (const resource of graph.keys()) {
    if (!visited.has(resource)) visit(resource);
  }
  return components;
}

function visitCycles(
  graph: DependencyGraph, onCycle: (cycle: Step[]) => void,
  contextualGroups: ReadonlySet<TemplateResource['path']> = new Set(),
) {
  const active = new Map<TemplateResource, number>();
  const checked = new Map<TemplateResource, Set<string>>();
  const trace: Step[] = [];
  const selections = new Map<string, string>();

  function visit(from: TemplateResource) {
    // Only groups with hostname-specific copies can recur under a different destination.
    const context = selections.size ? JSON.stringify([...selections].sort()) : '';
    const checkedContexts = checked.get(from) ?? new Set<string>();
    if (checkedContexts.has(context)) return;
    checked.set(from, checkedContexts);
    checkedContexts.add(context);
    active.set(from, trace.length);
    for (const edge of graph.get(from) ?? []) {
      const group = edge.kind === 'member' && contextualGroups.has(from.path) ? pointer(from.path) : undefined;
      const selected = group === undefined ? undefined : selections.get(group);
      if (selected !== undefined && selected !== edge.tag) continue;
      if (group !== undefined) selections.set(group, edge.tag);
      trace.push({ from, edge });
      const start = active.get(edge.to);
      if (start !== undefined) onCycle(trace.slice(start));
      else visit(edge.to);
      trace.pop();
      if (group !== undefined && selected === undefined) selections.delete(group);
    }
    active.delete(from);
  }

  for (const resource of graph.keys()) visit(resource);
}
