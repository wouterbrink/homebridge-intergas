import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const configure = fileURLToPath(new URL('../configure.mjs', import.meta.url));

test('updates existing Homebridge configuration without creating a bridge', t => {
  const home = mkdtempSync(join(tmpdir(), 'intergas-config-'));
  t.after(() => rmSync(home, {recursive: true, force: true}));
  const run = (...args) => spawnSync(process.execPath, [configure, ...args], {
    env: {...process.env, HOME: home, USERPROFILE: home}, encoding: 'utf8',
  });
  assert.notEqual(run('--enable-writes').status, 0);
  assert.equal(existsSync(join(home, '.homebridge')), false);

  const standardDir = join(home, '.homebridge');
  mkdirSync(standardDir);
  const configPath = join(standardDir, 'config.json');
  const customPath = join(home, 'custom-config.json');
  const config = {
    bridge: {name: 'Existing Bridge', username: 'AA:BB:CC:DD:EE:FF', pin: '123-45-678'},
    accessories: [{accessory: 'OtherAccessory'}, {accessory: 'IntergasThermostat', host: '192.168.1.100'}],
    platforms: [{platform: 'OtherPlatform'}],
  };
  writeFileSync(configPath, JSON.stringify(config), {mode: 0o600});
  writeFileSync(customPath, JSON.stringify(config), {mode: 0o600});

  assert.equal(run('--disable-writes').status, 0);
  const updated = JSON.parse(readFileSync(configPath, 'utf8'));
  assert.deepEqual(updated, {...config, accessories: [config.accessories[0], {...config.accessories[1], allowWrites: false}]});
  assert.deepEqual(JSON.parse(readFileSync(customPath, 'utf8')), config);

  assert.equal(run('--config', customPath, '--enable-writes').status, 0);
  assert.deepEqual(JSON.parse(readFileSync(customPath, 'utf8')), {
    ...config, accessories: [config.accessories[0], {...config.accessories[1], allowWrites: true}],
  });
});
