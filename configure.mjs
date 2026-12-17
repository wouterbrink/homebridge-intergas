import { existsSync, readFileSync, realpathSync, statSync, writeFileSync, renameSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { localIPv4 } from './dist/gateway.js';

const { values } = parseArgs({options: {
  config: {type: 'string'},
  'enable-writes': {type: 'boolean'},
  'disable-writes': {type: 'boolean'},
}});
const enable = values['enable-writes'] === true;
const disable = values['disable-writes'] === true;
if (enable && disable) throw new Error('Choose one write mode');
const configPath = values.config ?? join(homedir(), '.homebridge', 'config.json');
if (!existsSync(configPath)) throw new Error('Homebridge config not found. Set up Homebridge first, or pass --config with its existing config.json path.');
const path = realpathSync(configPath);
const file = statSync(path);
if (!file.isFile()) throw new Error('Expected an existing config.json file');
if (process.getuid && file.uid !== process.getuid()) {
  throw new Error('Run as the user who owns the Homebridge configuration, or use the Homebridge UI');
}
const config = JSON.parse(readFileSync(path, 'utf8'));
if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Invalid existing Homebridge config');
config.accessories ??= [];
if (!Array.isArray(config.accessories)) throw new Error('Invalid existing accessories array');
const entries = config.accessories.filter(a => a && (a.accessory === 'IntergasThermostat' || a.accessory === 'homebridge-intergas.IntergasThermostat'));
if (entries.length > 1) throw new Error('Multiple Intergas accessories found; edit the configuration manually');
let existing = entries[0];
if (enable || disable) {
  if (!existing) throw new Error('Configure the thermostat first');
  existing.allowWrites = enable;
} else {
  if (!process.stdin.isTTY) throw new Error('Run this command interactively in Terminal');
  let hidden = false;
  const output = new Writable({write(chunk, _encoding, callback) {
    if (!hidden) process.stdout.write(chunk);
    callback();
  }});
  const rl = createInterface({input: process.stdin, output, terminal: true});
  let host, username, password;
  try {
    const defaultHost = typeof existing?.host === 'string' && localIPv4(existing.host) ? existing.host : '';
    host = (await rl.question(defaultHost ? 'Gateway IP [' + defaultHost + ']: ' : 'Gateway IP: ')).trim() || defaultHost;
    if (!localIPv4(host)) throw new Error('Enter a private IPv4 address');
    username = (await rl.question('Gateway username [admin]: ')).trim() || 'admin';
    if (username.includes(':')) throw new Error('Username cannot contain a colon');
    process.stdout.write('Gateway password (hidden): ');
    hidden = true;
    password = await rl.question('');
    hidden = false;
    process.stdout.write('\n');
    if (!password) throw new Error('Password is required');
  } finally { rl.close(); }
  const entry = {accessory: 'IntergasThermostat', name: existing?.name ?? 'Intergas Thermostat',
    host, username, password, heater: existing?.heater ?? 0, thermostat: existing?.thermostat ?? 0,
    pollInterval: existing?.pollInterval ?? 30,
    allowWrites: existing?.allowWrites === undefined ? true : existing.allowWrites};
  if (existing) Object.assign(existing, entry);
  else {
    config.accessories.push(entry);
    existing = entry;
  }
}
if (existsSync(path)) {
  const backup = path + '.before-intergas-' + Date.now();
  writeFileSync(backup, readFileSync(path), {mode: 0o600, flag: 'wx'});
  console.log('Saved a private configuration backup at ' + backup);
}
const temp = path + '.intergas-' + process.pid;
writeFileSync(temp, JSON.stringify(config, null, 2) + '\n', {mode: 0o600, flag: 'wx'});
renameSync(temp, path);
chmodSync(path, 0o600);
const writesEnabled = existing.allowWrites === undefined || existing.allowWrites === true;
console.log('Updated ' + path + (writesEnabled ? ' (writes enabled)' : ' (read-only)') + '. Restart Homebridge.');
