# Homebridge Intergas

Control your Intergas Comfort Touch thermostat in Apple Home over your local network. No cloud API required.

Supports the Incomfort LAN2RF gateway with a local web interface. Requires Homebridge 2.x and Node.js 22.12+, 24 or 26.

## Getting started

### 1. Install Homebridge

If you don't have Homebridge yet, install it separately using the [official installation guide](https://homebridge.io/how-to-install-homebridge).

**Already running Homebridge?** Skip to step 2. No second bridge is needed.

### 2. Install the plugin

Run these commands on your existing Homebridge host (or inside its container). The plugin is not yet published to npm:

```sh
git clone https://github.com/wouterbrink/homebridge-intergas.git
cd homebridge-intergas
npm ci
PACKAGE="$PWD/$(npm pack --silent)"
```

Install it using your Homebridge installation method:

- Standard npm installation: `npm install -g "$PACKAGE"` (use the same npm environment and permissions as Homebridge).
- Homebridge Raspberry Pi image / managed package: `sudo hb-service add "$PACKAGE"`

### 3. Configure the plugin

Open the Homebridge UI's configuration editor (or edit your existing `config.json`) and add this object to the `accessories` array. Keep your other accessories and bridge settings:

```json
{
  "accessory": "IntergasThermostat",
  "name": "Intergas Thermostat",
  "host": "GATEWAY_IP",
  "username": "admin",
  "password": "GATEWAY_PASSWORD"
}
```

Replace the gateway details and restart your existing Homebridge instance.

If Homebridge is already paired, the thermostat appears in Apple Home automatically. Otherwise, follow the [Apple Home pairing guide](https://github.com/homebridge/homebridge/wiki/Connecting-Homebridge-To-HomeKit).

## Configuration

Temperature control and thermostat synchronization are enabled by default. Polling is every 30 seconds.

- `allowWrites: false` — read-only mode.
- `legacySetpoint: false` — use the gateway's override field for the target temperature.

Optional CLI helper: run `node configure.mjs --config /path/to/config.json` as the owner of the existing Homebridge configuration.

**Note:** The gateway uses HTTP Basic authentication on your LAN. Do not expose it to the internet. Only room temperature setpoints (5–30°C) are writable.

## Development

`npm test`

MIT License. Not affiliated with Intergas.
