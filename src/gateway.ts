// Protocol references: jbouwh/incomfort-client and Home Assistant's incomfort climate integration.
// Only the documented local room setpoint endpoint is writable.
export interface GatewayConfig {
  host: string;
  username: string;
  password: string;
  heater: number;
  thermostat: number;
  legacySetpoint: boolean;
}
export interface Snapshot {
  current: number;
  target: number;
  setpoint: number;
  override: number | null;
  heating: boolean;
}

export const MIN_TEMP = 5;
export const MAX_TEMP = 30;

export function localIPv4(host: string): boolean {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  const parts = host.split('.');
  const bytes = parts.map(Number);
  if (bytes.some((v, i) => v > 255 || String(v) !== parts[i])) return false;
  const [a, b] = bytes;
  return a === 10 || a === 127 || (a === 172 && b! >= 16 && b! <= 31) || (a === 192 && b === 168);
}
function decode(data: Record<string, unknown>, field: string): number | null {
  const msb = data[field + '_msb'];
  const lsb = data[field + '_lsb'];
  if (typeof msb !== 'number' || typeof lsb !== 'number' ||
      !Number.isInteger(msb) || !Number.isInteger(lsb) || msb < 0 || msb > 255 || lsb < 0 || lsb > 255) {
    throw new Error('Invalid gateway temperature field: ' + field);
  }
  const raw = msb * 256 + lsb;
  return raw === 32767 || raw === 65535 ? null : raw / 100;
}
export function parseSnapshot(raw: unknown, room: number, legacy = true): Snapshot {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid gateway response');
  const data = raw as Record<string, unknown>;
  const suffix = room + 1;
  const current = decode(data, 'room_temp_' + suffix);
  const setpoint = decode(data, 'room_temp_set_' + suffix);
  const override = decode(data, 'room_set_ovr_' + suffix);
  if (current === null || current < 0 || current > 60 || setpoint === null ||
      setpoint < MIN_TEMP || setpoint > MAX_TEMP) throw new Error('Selected thermostat has no valid temperature or setpoint');
  const activeOverride = override !== null && override >= MIN_TEMP && override <= MAX_TEMP ? override : null;
  const io = data.IO;
  if (typeof io !== 'number' || !Number.isInteger(io) || io < 0 || io > 255) throw new Error('Invalid gateway status');
  // Burner and pump active, no domestic hot-water demand or boiler fault.
  const heating = (io & 0x0a) === 0x0a && (io & 0x05) === 0;
  return {current, target: !legacy && activeOverride !== null ? activeOverride : setpoint, setpoint, override: activeOverride, heating};
}

export function encodeSetpoint(temp: number): number {
  if (!Number.isFinite(temp) || temp < MIN_TEMP || temp > MAX_TEMP ||
      Math.abs(temp * 2 - Math.round(temp * 2)) > 1e-8) {
    throw new Error('Target must be 5–30 °C in 0.5 °C increments');
  }
  return Math.round((temp - MIN_TEMP) * 10);
}

export class Gateway {
  private readonly origin: string;
  private readonly authorization: string;
  constructor(private readonly config: GatewayConfig, private readonly transport: typeof fetch = fetch) {
    if (!localIPv4(config.host)) throw new Error('host must be a private IPv4 address');
    if (!config.username || !config.password || config.username.includes(':')) throw new Error('Gateway credentials required');
    if (!Number.isInteger(config.heater) || config.heater < 0 || config.heater > 7 ||
        !Number.isInteger(config.thermostat) || config.thermostat < 0 || config.thermostat > 1) {
      throw new Error('Invalid heater or thermostat index');
    }
    this.origin = 'http://' + config.host;
    this.authorization = 'Basic ' + Buffer.from(config.username + ':' + config.password).toString('base64');
  }

  private async request(extra: Record<string, string> = {}): Promise<Snapshot> {
    const url = new URL('/protect/data.json', this.origin);
    url.search = new URLSearchParams({heater: String(this.config.heater), ...extra}).toString();
    let response: Response;
    try {
      response = await this.transport(url, {
        method: 'GET', headers: {Authorization: this.authorization, Accept: 'application/json'},
        redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(3500),
      });
    } catch {
      throw new Error('Gateway unreachable or request timed out');
    }
    if (response.status === 401 || response.status === 403) throw new Error('Gateway credentials rejected');
    if (!response.ok) throw new Error('Gateway HTTP status ' + response.status);
    let raw: unknown;
    try { raw = await response.json(); } catch { throw new Error('Gateway did not return valid JSON'); }
    return parseSnapshot(raw, this.config.thermostat, this.config.legacySetpoint);
  }

  read(): Promise<Snapshot> { return this.request(); }
  setTemperature(temp: number): Promise<Snapshot> {
    return this.request({thermostat: String(this.config.thermostat), setpoint: String(encodeSetpoint(temp))});
  }
}
