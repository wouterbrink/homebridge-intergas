import type { AccessoryConfig, AccessoryPlugin, API, Logging } from 'homebridge';
import { Gateway, MIN_TEMP, MAX_TEMP, encodeSetpoint, type Snapshot } from './gateway.js';

const PLUGIN = 'homebridge-intergas';
const ACCESSORY = 'IntergasThermostat';

export default function register(api: API): void {
  api.registerAccessory(PLUGIN, ACCESSORY, IntergasThermostat);
}

export class IntergasThermostat implements AccessoryPlugin {
  private readonly gateway: Gateway;
  private readonly information;
  private readonly service;
  private readonly interval: ReturnType<typeof setInterval>;
  private readonly allowWrites: boolean;
  private readonly pollMs: number;
  private snapshot?: Snapshot;
  private updatedAt = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private activeRead?: Promise<Snapshot>;
  private wasUnavailable = false;

  constructor(private readonly log: Logging, config: AccessoryConfig, private readonly api: API) {
    const { Service, Characteristic: C } = api.hap;
    this.allowWrites = config.allowWrites === undefined || config.allowWrites === true;
    const pollSeconds = config.pollInterval ?? 30;
    if (typeof pollSeconds !== 'number' || !Number.isInteger(pollSeconds) || pollSeconds < 15 || pollSeconds > 300) {
      throw new Error('pollInterval must be 15–300 seconds');
    }
    this.pollMs = pollSeconds * 1000;
    this.gateway = new Gateway({
      host: config.host, username: config.username ?? 'admin', password: config.password,
      heater: config.heater ?? 0, thermostat: config.thermostat ?? 0, legacySetpoint: config.legacySetpoint !== false,
    });

    this.information = new Service.AccessoryInformation()
      .setCharacteristic(C.Manufacturer, 'Intergas')
      .setCharacteristic(C.Model, 'Incomfort LAN2RF')
      .setCharacteristic(C.SerialNumber, 'LAN2RF-' + (config.heater ?? 0) + '-' + (config.thermostat ?? 0));
    this.service = new Service.Thermostat(config.name);
    this.service.getCharacteristic(C.CurrentTemperature).onGet(async () => (await this.getState()).current);
    this.service.getCharacteristic(C.TargetTemperature)
      .setProps({minValue: MIN_TEMP, maxValue: MAX_TEMP, minStep: 0.5})
      .onGet(async () => (await this.getState()).target)
      .onSet(async value => {
        if (!this.allowWrites) {
          this.log.warn('Temperature writes disabled by configuration.');
          throw new api.hap.HapStatusError(api.hap.HAPStatus.READ_ONLY_CHARACTERISTIC);
        }
        try {
          const temp = Number(value);
          encodeSetpoint(temp);
          await this.serial(async () => {
            // Validate that the selected thermostat is reachable before any write.
            await this.gateway.read();
            const result = await this.gateway.setTemperature(temp);
            this.publish(result);
            if (Math.abs(result.target - temp) >= 0.05) {
              this.log.warn('Gateway accepted the request; new target not yet reported. Check the next poll.');
            }
          });
        } catch (error) {
          this.log.warn('Could not set target: %s', this.errorMessage(error));
          this.updatedAt = 0;
          throw this.communicationError();
        }
      });
    this.service.getCharacteristic(C.CurrentHeatingCoolingState).onGet(async () =>
      (await this.getState()).heating ? C.CurrentHeatingCoolingState.HEAT : C.CurrentHeatingCoolingState.OFF);
    // This gateway controls a heat setpoint, not independent boiler on/off or cooling modes.
    this.service.getCharacteristic(C.TargetHeatingCoolingState)
      .setProps({validValues: [C.TargetHeatingCoolingState.HEAT]})
      .onGet(() => C.TargetHeatingCoolingState.HEAT)
      .onSet(value => {
        if (value !== C.TargetHeatingCoolingState.HEAT) {
          throw new api.hap.HapStatusError(api.hap.HAPStatus.INVALID_VALUE_IN_REQUEST);
        }
      })
      .updateValue(C.TargetHeatingCoolingState.HEAT);
    this.service.getCharacteristic(C.TemperatureDisplayUnits).onGet(() => C.TemperatureDisplayUnits.CELSIUS)
      .updateValue(C.TemperatureDisplayUnits.CELSIUS);

    this.log.info('Local Intergas thermostat configured (%s, polling every %ss)', this.allowWrites ? 'temperature writes enabled' : 'read-only', pollSeconds);
    this.interval = setInterval(() => { void this.refresh().catch(() => undefined); }, this.pollMs);
    this.interval.unref();
    api.on('shutdown', () => clearInterval(this.interval));
    void this.refresh().catch(() => undefined);
  }

  getServices() { return [this.information, this.service]; }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }
  private communicationError() {
    return new this.api.hap.HapStatusError(this.api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  }
  private errorMessage(error: unknown): string { return error instanceof Error ? error.message : 'Unknown error'; }
  private async getState(): Promise<Snapshot> {
    if (this.snapshot && Date.now() - this.updatedAt < this.pollMs && this.updatedAt !== 0) return this.snapshot;
    try { return await this.refresh(); } catch { throw this.communicationError(); }
  }
  private refresh(): Promise<Snapshot> {
    if (this.activeRead) return this.activeRead;
    this.activeRead = this.serial(async () => {
      try {
        const state = await this.gateway.read();
        this.publish(state);
        return state;
      } catch (error) {
        this.updatedAt = 0;
        if (!this.wasUnavailable) this.log.warn('Gateway unavailable: %s', this.errorMessage(error));
        this.wasUnavailable = true;
        const C = this.api.hap.Characteristic;
        for (const characteristic of [C.CurrentTemperature, C.TargetTemperature, C.CurrentHeatingCoolingState]) {
          this.service.getCharacteristic(characteristic).updateValue(this.communicationError());
        }
        throw error;
      }
    }).finally(() => { this.activeRead = undefined; });
    return this.activeRead;
  }
  private publish(state: Snapshot): void {
    this.snapshot = state;
    this.updatedAt = Date.now();
    if (this.wasUnavailable) this.log.info('Gateway connection restored.');
    this.wasUnavailable = false;
    const C = this.api.hap.Characteristic;
    this.service.getCharacteristic(C.CurrentTemperature).updateValue(state.current);
    this.service.getCharacteristic(C.TargetTemperature).updateValue(state.target);
    this.service.getCharacteristic(C.CurrentHeatingCoolingState).updateValue(
      state.heating ? C.CurrentHeatingCoolingState.HEAT : C.CurrentHeatingCoolingState.OFF);
  }
}
