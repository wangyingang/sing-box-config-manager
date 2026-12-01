import { isJson, object, objects } from './json.js';
import { pointer } from './template-jsonc.js';
import type { expandOutbounds } from './template-outbounds.js';
import type { Diagnostic, Json, Obj } from './types.js';

type Report = (diagnostic: Diagnostic) => void;

const http2Fields = ['idle_timeout', 'keep_alive_period', 'stream_receive_window', 'connection_receive_window', 'max_concurrent_streams'];
const http3OnlyFields = ['initial_packet_size', 'disable_path_mtu_discovery'];

export function appendHttpClients(config: Obj, clients: readonly Obj[] = [], report: Report) {
  if (!clients.length) return;
  if (config.http_clients !== undefined && !Array.isArray(config.http_clients)) {
    report({ severity: 'error', code: 'TEMPLATE_HTTP_CLIENTS_INVALID', path: '/http_clients',
      message: '模板的 http_clients 必须是数组才能追加用户 HTTP 客户端' });
    return;
  }
  const templateClients = config.http_clients ?? [];
  const appended = clients.map((client, index) => {
    const path = `/http_clients/${templateClients.length + index}`;
    if (!object(client) || !isJson(client)) {
      report({ severity: 'error', code: 'USER_HTTP_CLIENT_INVALID', path, message: '用户 HTTP 客户端需要可序列化的 JSON 对象' });
      return null;
    }
    if (typeof client.tag !== 'string' || !client.tag.trim()) {
      report({ severity: 'error', code: 'TAG_REQUIRED', path: `${path}/tag`,
        message: '用户 HTTP 客户端必须有非空的本地 tag' });
    }
    return structuredClone(client);
  });
  config.http_clients = [...templateClients, ...appended];
}

export function validateHttpClients(
  config: Obj, { tags, dnsServers }: ReturnType<typeof expandOutbounds>['resources'],
  ruleSetReferences: ReadonlyMap<string, Json>, report: Report,
) {
  const httpClients = new Set(objects(config.http_clients).map(client => client.tag));
  function checkReference(value: Json, path: string, targets: Pick<ReadonlySet<string>, 'has'>, resource: string) {
    if (typeof value !== 'string' || !value.trim()) {
      report({ severity: 'error', code: 'REFERENCE_TYPE_INVALID', path, message: `${resource}引用需要非空的字符串 tag` });
    } else if (!targets.has(value)) {
      const other = tags.get(value);
      const tag = JSON.stringify(value);
      report({ severity: 'error', code: other ? 'REFERENCE_TYPE_INVALID' : 'REFERENCE_MISSING', path,
        message: other ? `${tag} 指向 ${pointer(other)}，此处需要${resource}` : `${resource} ${tag} 不存在` });
    }
  }

  function validateDefinition(client: Obj, path: string) {
    for (const [key, options] of Object.entries(client)) {
      if (key.toLowerCase() !== 'domain_resolver' || !object(options)) continue;
      for (const field of Object.keys(options)) {
        if (field.toLowerCase() !== 'client_subnet') continue;
        report({ severity: 'error', code: 'TEMPLATE_FIXED_CLIENT_SUBNET', path: `${path}/${key}/${field}`,
          message: 'HTTP 客户端不能固定 client_subnet，ECS 网段只能由本次请求提供' });
      }
    }
    const resolver = client.domain_resolver;
    const server = object(resolver) ? resolver.server : resolver;
    if (server !== undefined && server !== '') {
      const resolverPath = `${path}/domain_resolver${object(resolver) ? '/server' : ''}`;
      checkReference(server, resolverPath, dnsServers, 'DNS 服务器');
    }
    // The native Schema exposes the combined field set for all HTTP versions.
    const version = client.version || 2;
    const unsupported = version === 1 ? [...http2Fields, ...http3OnlyFields] : version === 2 ? http3OnlyFields : [];
    for (const field of unsupported) {
      if (!Object.hasOwn(client, field)) continue;
      report({ severity: 'error', code: 'HTTP_CLIENT_VERSION_FIELD_INVALID', path: `${path}/${field}`,
        message: `HTTP/${version} 客户端不支持 ${field}` });
    }
  }

  if (Array.isArray(config.http_clients)) {
    for (const [index, client] of config.http_clients.entries()) {
      if (object(client)) validateDefinition(client, `/http_clients/${index}`);
    }
  }
  const route = config.route;
  const defaultClient = object(route) ? route.default_http_client : undefined;
  if (defaultClient !== undefined && defaultClient !== '') {
    checkReference(defaultClient, '/route/default_http_client', httpClients, 'HTTP 客户端');
  }
  for (const [path, client] of ruleSetReferences) {
    if (object(client)) validateDefinition(client, path);
    else checkReference(client, path, httpClients, 'HTTP 客户端');
  }
}
