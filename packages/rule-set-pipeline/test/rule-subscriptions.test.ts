import { readV3Fixture } from './fixtures/baseline-configuration.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { configuredSubscriptions, parseProjectedConfiguration } from '../src/configuration.js';

test('historical v3 configuration maps compatible v2 subscription usages to the same stable files', () => {
  for (const branch of ['main', 'acceptance-subscriptions']) {
    const historical = parseProjectedConfiguration(readV3Fixture());
    const configuration = parseProjectedConfiguration(JSON.stringify({ ...historical, target: { ...historical.target, branch } }));
    const subscriptions = configuredSubscriptions(configuration);
    assert.deepEqual(Object.keys(subscriptions), ['openai', 'anthropic', 'google-deepmind', 'china-ips', 'chatgpt-voice',
      'china-domains', 'global', 'apple', 'microsoft', 'docker', 'github', 'google', 'youtube', 'gfw', 'onedrive', 'stream']);
    for (const [id, subscription] of Object.entries(subscriptions)) {
      assert.equal(subscription.systemRuleSetId, id);
      const route = subscription.projections.route;
      const prefix = `https://raw.githubusercontent.com/wangyingang/sing-box-rule-artifacts/${branch}/stable/${id}`;
      const ip = id === 'china-ips' || id === 'chatgpt-voice';
      const stem = ip ? 'ips' : 'domains';
      assert.deepEqual(route, { formats: {
        binary: { url: `${prefix}/${stem}.srs`, requiredCapabilities: [] },
        source: { url: `${prefix}/${stem}.json`, requiredCapabilities: [] },
      } });
      assert.deepEqual(subscription.projections[ip ? 'dns-response' : 'dns-query'], route);
      assert.deepEqual(subscription.projections[ip ? 'dns-query' : 'dns-response'], { unavailable: 'empty' });
    }
  }
});
