import type { TemplateExpansionInput } from '../src/index.js';
import schema14 from '../schemas/sing-box-1.14.4.json' with { type: 'json' };

export const ecsTemplate = `// @sing-box-version 1.14
{
  "dns": {
    "servers": [{ "type": "udp", "tag": "dns-proxy", "server": "192.0.2.53" }],
    "rules": [
      { "domain": "github.com", "action": "route", "server": "dns-proxy" },
      { "action": "evaluate", "server": "dns-proxy", "tag": "first-answer", "remove_client_subnet": true },
      // @with-ecs
      { "query_type": "A", "match_response": "first-answer", "response_rcode": "NOERROR", "rule_set": "china-ips",
        "action": "evaluate", "server": "dns-proxy", "tag": "second-answer", "remove_client_subnet": true },
      // @with-ecs
      { "match_response": "second-answer", "response_rcode": "NOERROR", "rule_set": "china-ips", "action": "respond" },
      { "match_response": "first-answer", "action": "respond" },
      { "action": "predefined", "rcode": "SERVFAIL" }
    ]
  },
  "outbounds": [{ "type": "direct", "tag": "direct" }],
  "route": {
    "rules": [{ "rule_set": "china-ips", "action": "route", "outbound": "direct" }],
    "rule_set": [{ "type": "inline", "tag": "china-ips", "rules": [{ "ip_cidr": "223.5.5.0/24" }] }]
  }
}`;

export const ecsInput = {
  template: ecsTemplate, platform: 'macos-standalone', target: { version: '1.14.4', schema: schema14 },
} satisfies TemplateExpansionInput;
