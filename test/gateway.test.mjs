import test from 'node:test';
import assert from 'node:assert/strict';
import { Gateway, parseSnapshot, encodeSetpoint, localIPv4 } from '../dist/gateway.js';

// An anonymized fixture reflecting the gateway protocol and the sample readings.
const fixture = { room_temp_1_lsb: 120, room_temp_1_msb: 7,
  room_temp_set_1_lsb: 158, room_temp_set_1_msb: 7,
  room_set_ovr_1_lsb: 0, room_set_ovr_1_msb: 0,
  room_temp_2_lsb: 255, room_temp_2_msb: 127,
  room_temp_set_2_lsb: 255, room_temp_set_2_msb: 127,
  room_set_ovr_2_lsb: 0, room_set_ovr_2_msb: 0, IO: 10 };
const config = {host: '192.168.1.100', username: 'admin', password: 'mock-password', heater: 0, thermostat: 0, legacySetpoint: false};
test('decodes actual sample and heating', () => {
  assert.deepEqual(parseSnapshot(fixture, 0), {current: 19.12, target: 19.5, setpoint: 19.5, override: null, heating: true});
});
test('uses actual setpoint by default and supports explicit override reporting', () => {
  const data = {...fixture, room_set_ovr_1_lsb: 52, room_set_ovr_1_msb: 8};
  assert.equal(parseSnapshot(data, 0).target, 19.5);
  assert.equal(parseSnapshot(data, 0, false).target, 21);
  assert.equal(parseSnapshot(data, 0, true).target, 19.5);
});
test('never shows hot-water burn, fault, or idle as room heating', () => {
  for (const IO of [0, 8, 2, 14, 11]) assert.equal(parseSnapshot({...fixture, IO}, 0).heating, false);
});
test('rejects absent thermostat and invalid fields instead of bogus temperatures', () => {
  assert.throws(() => parseSnapshot(fixture, 1));
  assert.throws(() => parseSnapshot({...fixture, room_temp_1_lsb: 256}, 0));
  assert.throws(() => parseSnapshot({...fixture, IO: undefined}, 0));
});
test('setpoint encoding and guardrails', () => {
  assert.equal(encodeSetpoint(5), 0);
  assert.equal(encodeSetpoint(19.5), 145);
  assert.equal(encodeSetpoint(30), 250);
  for (const v of [4, 30.5, 19.1, NaN, Infinity]) assert.throws(() => encodeSetpoint(v));
});
test('private IP validation', () => {
  for (const v of ['192.168.1.100', '10.0.0.1', '172.16.0.1', '127.0.0.1']) assert.equal(localIPv4(v), true);
  for (const v of ['8.8.8.8', '172.32.0.1', '192.168.0.300', '192.168.001.1', 'evil.invalid', '192.168.1.2:80']) assert.equal(localIPv4(v), false);
});
test('uses protected endpoint, Basic auth, no redirects and correct encoded write', async () => {
  const calls = [];
  const gateway = new Gateway(config, async (url, opts) => {
    calls.push([String(url), opts]); return Response.json(fixture);
  });
  await gateway.read();
  await gateway.setTemperature(20);
  assert.equal(calls[0][0], 'http://192.168.1.100/protect/data.json?heater=0');
  assert.equal(calls[1][0], 'http://192.168.1.100/protect/data.json?heater=0&thermostat=0&setpoint=150');
  assert.equal(calls[0][1].headers.Authorization, 'Basic ' + Buffer.from('admin:mock-password').toString('base64'));
  assert.equal(calls[0][1].redirect, 'error');
  await assert.rejects(async () => gateway.setTemperature(99));
  assert.equal(calls.length, 2);
});
test('auth errors, malformed replies, and transport failures fail safely', async () => {
  for (const make of [
    async () => new Response('', {status: 401}),
    async () => new Response('oops'),
    async () => { throw new Error('mock network failure'); },
  ]) await assert.rejects(new Gateway(config, make).read());
});
