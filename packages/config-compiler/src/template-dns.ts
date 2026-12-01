import ipaddr from 'ipaddr.js';
import { isJson, object } from './json.js';
import type { TemplateRulePreview } from './template-expansion.js';
import { isOutboundReferenceField } from './template-inspection.js';
import { pointer } from './template-jsonc.js';
import type { expandOutbounds, TemplateResource } from './template-outbounds.js';
import type { Diagnostic, Json, Obj } from './types.js';

type Report = (diagnostic: Diagnostic) => void;
type DependencyTarget = { to: TemplateResource; path: string; tag: string };
type ResolveDependency = DependencyTarget & { kind: 'resolve'; subject?: string };
type Dependency = ResolveDependency | (DependencyTarget & { kind: 'detour' | 'member' });

const remoteDnsTypes = new Set(['udp', 'tcp', 'tls', 'https', 'quic', 'h3']);

export function appendDnsServers(config: Obj, servers: readonly Obj[] = [], report: Report) {
  if (!servers.length) return false;
  if (config.dns === undefined) config.dns = {};
  if (!object(config.dns) || (config.dns.servers !== undefined && !Array.isArray(config.dns.servers))) {
    report({ severity: 'error', code: 'TEMPLATE_DNS_SERVERS_INVALID', path: object(config.dns) ? '/dns/servers' : '/dns',
      message: '追加用户 DNS 服务器需要对象形式的 dns 和数组形式的 servers' });
    return false;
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
  return templateServers.length === 0 && (config.dns.final === undefined || config.dns.final === '');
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
  preview: Record<'dns' | 'route', TemplateRulePreview[]>, report: Report,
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
    const dnsRule = source.location.path.startsWith('/dns/');
    const referencesServer = dnsRule ? action.action === 'route' || action.action === 'evaluate' : action.action === 'resolve';
    if (referencesServer && typeof action.server === 'string' && action.server) {
      findServer(action.server, `${source.location.path}/server`);
    }
  }

  const graph = new Map<TemplateResource, Dependency[]>();
  const directResolvers = new Map<TemplateResource, ResolveDependency>();
  for (const [tag, outbound] of outbounds) {
    const dependencies: Dependency[] = [];
    graph.set(outbound, dependencies);
    const { definition, path } = outbound;
    const hasDialer = isOutboundReferenceField([...path, 'detour'], definition.type, undefined, undefined);
    const ownResolver = hasDialer && resolver(definition.domain_resolver, pointer([...path, 'domain_resolver']));
    const ownServer = ownResolver && findServer(ownResolver.tag, ownResolver.path);
    if (hasDialer && (definition.type === 'direct' || serverIsDomain(definition.server))) {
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
      if (to) dependencies.push({ ...edge, to });
    }
  }
  const startup = new Map<TemplateResource, Dependency[]>();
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
      const outbound = outbounds.get(tag);
      if (!outbound) continue;
      const to = !configured && serverIsDomain(definition.server)
        ? forwardDnsDomain(outbound, `${serverTag} 的服务器域名`, graph, directResolvers)
        : outbound;
      dependencies.push({ tag, to, kind: 'detour', path: pointer([...path, 'detour']) });
    }
  }
  visitCycles(startup, cycle => {
    const path = [...cycle.map(({ from }) => resourceTag(from)), resourceTag(cycle[0].from)].join(' → ');
    report({ severity: 'error', code: 'DNS_DEPENDENCY_CYCLE', path: cycle[0].edge.path,
      message: `DNS 服务器启动依赖循环：${path}` });
  });
  visitCycles(graph, cycle => reportRuntimeCycle(cycle, report));
}

function forwardDnsDomain(
  outbound: TemplateResource, subject: string, graph: Map<TemplateResource, Dependency[]>,
  directResolvers: Map<TemplateResource, ResolveDependency>,
) {
  // Groups forward the destination unchanged. Only a direct member needs its DNS hostname;
  // a proxy dials its own server, so its existing dependencies already apply.
  const forwarded = new Map<TemplateResource, TemplateResource>();
  function forward(resource: TemplateResource): TemplateResource {
    const previous = forwarded.get(resource);
    if (previous) return previous;
    const resolve = directResolvers.get(resource);
    const members = graph.get(resource)?.filter(edge => edge.kind === 'member') ?? [];
    if (!resolve && !members.length) return resource;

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
    const group = String(resourceTag(from));
    const member = selections.get(group);
    // A group's destination-specific copies must choose the same member on a cycle.
    if (member !== undefined && member !== edge.tag) return;
    selections.set(group, edge.tag);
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

function visitCycles(graph: Map<TemplateResource, Dependency[]>, onCycle: (cycle: Step[]) => void) {
  const active = new Map<TemplateResource, number>();
  const checked = new Set<TemplateResource>();
  const trace: Step[] = [];

  function visit(from: TemplateResource) {
    active.set(from, trace.length);
    for (const edge of graph.get(from) ?? []) {
      trace.push({ from, edge });
      const start = active.get(edge.to);
      if (start !== undefined) onCycle(trace.slice(start));
      else if (!checked.has(edge.to)) visit(edge.to);
      trace.pop();
    }
    active.delete(from);
    checked.add(from);
  }

  for (const resource of graph.keys()) {
    if (!checked.has(resource)) visit(resource);
  }
}
