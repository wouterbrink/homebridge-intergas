import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import hap from '@homebridge/hap-nodejs';
import register from '../dist/index.js';

const sample = {room_temp_1_lsb: 120, room_temp_1_msb: 7,
  room_temp_set_1_lsb: 158, room_temp_set_1_msb: 7,
  room_set_ovr_1_lsb: 0, room_set_ovr_1_msb: 0, IO: 10};
const {Characteristic: C, Service} = hap;
const logger = {info() {}, warn() {}};
const config = {name: 'Test Intergas', host: '127.0.0.1', username: 'admin', password: 'mock', pollInterval: 30};

test('registers a real HAP thermostat; writes by default, read-only opt-out, and heat-only restrictions', async t => {
  const api = Object.assign(new EventEmitter(), {hap});
  let Accessory;
  api.registerAccessory = (plugin, name, constructor) => {
    assert.equal(plugin, 'homebridge-intergas');
    assert.equal(name, 'IntergasThermostat');
    Accessory = constructor;
  };
  register(api);
  let writes = 0;
  let data = {...sample};
  t.mock.method(globalThis, 'fetch', async url => {
    const target = url.searchParams.get('setpoint');
    if (target !== null) {
      writes++;
      const raw = 500 + Number(target) * 10;
      data = {...data, room_set_ovr_1_msb: raw >> 8, room_set_ovr_1_lsb: raw & 255,
        room_temp_set_1_msb: raw >> 8, room_temp_set_1_lsb: raw & 255};
    }
    return Response.json(data);
  });
  t.after(() => api.emit('shutdown'));
  const readOnly = new Accessory(logger, {...config, allowWrites: false}, api);
  const readonlyService = readOnly.getServices().find(s => s instanceof Service.Thermostat);
  const curr = readonlyService.getCharacteristic(C.CurrentTemperature);
  const current = await curr.handleGetRequest();
  assert.ok(Math.abs(current - 19.12) < 0.1);
  assert.equal(await readonlyService.getCharacteristic(C.TargetTemperature).handleGetRequest(), 19.5);
  assert.equal(await readonlyService.getCharacteristic(C.CurrentHeatingCoolingState).handleGetRequest(), C.CurrentHeatingCoolingState.HEAT);
  await assert.rejects(readonlyService.getCharacteristic(C.TargetTemperature).handleSetRequest(20));
  assert.equal(writes, 0);
  const writable = new Accessory(logger, config, api);
  const service = writable.getServices().find(s => s instanceof Service.Thermostat);
  const target = service.getCharacteristic(C.TargetTemperature);
  await target.handleGetRequest();
  await target.handleSetRequest(20);
  assert.equal(writes, 1);
  assert.equal(await target.handleGetRequest(), 20);
  const mode = service.getCharacteristic(C.TargetHeatingCoolingState);
  assert.deepEqual(mode.props.validValues, [C.TargetHeatingCoolingState.HEAT]);
  assert.equal(await mode.handleGetRequest(), C.TargetHeatingCoolingState.HEAT);
  // HAP may reject invalid enum values before the plugin's set handler.
  await assert.rejects(mode.handleSetRequest(C.TargetHeatingCoolingState.OFF));
  assert.equal(writes, 1);
});

test('failed reads surface communication failure', async t => {
  const api = Object.assign(new EventEmitter(), {hap});
  let Accessory;
  api.registerAccessory = (_plugin, _name, constructor) => { Accessory = constructor; };
  register(api);
  t.mock.method(globalThis, 'fetch', async () => new Response('', {status: 401}));
  t.after(() => api.emit('shutdown'));
  const accessory = new Accessory(logger, config, api);
  const service = accessory.getServices().find(s => s instanceof Service.Thermostat);
  await assert.rejects(service.getCharacteristic(C.CurrentTemperature).handleGetRequest());
});

test('reports the thermostat setpoint by default, ignoring a stale override', async t => {
  const api = Object.assign(new EventEmitter(), {hap});
  let Accessory;
  api.registerAccessory = (_plugin, _name, constructor) => { Accessory = constructor; };
  register(api);
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    ...sample, room_set_ovr_1_lsb: 52, room_set_ovr_1_msb: 8,
  }));
  t.after(() => api.emit('shutdown'));
  for (const [options, expected] of [[{}, 19.5], [{legacySetpoint: true}, 19.5], [{legacySetpoint: false}, 21]]) {
    const accessory = new Accessory(logger, {...config, ...options}, api);
    const service = accessory.getServices().find(s => s instanceof Service.Thermostat);
    assert.equal(await service.getCharacteristic(C.TargetTemperature).handleGetRequest(), expected);
  }
});
