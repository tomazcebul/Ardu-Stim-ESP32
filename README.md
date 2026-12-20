# Ardu-Stim ESP32

[Firmware and host checks](https://github.com/tomazcebul/Ardu-Stim-ESP32/actions/workflows/firmware.yml)
| [License](LICENSE)
| [Upstream project](https://github.com/speeduino/Ardu-Stim)

Generate crank and cam signals on an ESP32 or ESP32-S3 for ECU bench
testing. Use the offline browser console for live RPM control or load a
repeatable sequence of ramps, missing and extra teeth, signal loss and cam
phase changes. SYNC and MARK outputs let a logic analyzer correlate the
stimulus with the controller's response.

**Experimental.** Both ESP32 targets build and the host tests exercise all
64 patterns. GPIO levels, jitter, output skew and operation with a physical
ECU have not been verified. This fork does not ship an ESP32 binary release.

## Try it without hardware

From the repository root, build the [console](UI) once with Node.js
22.18 or newer and npm:

```text
cd UI
npm ci --ignore-scripts
npm run build
```

Open `UI/dist/Ardu-Stim.html` in desktop Chrome or Edge. Copy just that
file to another PC. No server, installer or internet connection is needed
at runtime. Try **Scenarios** and select step 2 of the 60-2 example to see
the crank signal disappear while Cam 1 continues. See the
[browser guide](docs/getting-started.md#browser-console) for USB control.

## Quick start

Use a **3.3 V logic bench only**. Do not connect to a running engine,
vehicle bus, power drivers or live loads. Check the [illustrated pin map](docs/wiring.md)
before connecting anything to the GPIOs.

With [PlatformIO Core installed](docs/getting-started.md), build both
targets from the repository root. This does not upload firmware.

```text
cd ardustim
pio run -e esp32dev -e esp32-s3-devkitc-1
```

[Upload only the matching image](docs/getting-started.md#3-upload-to-the-simulator).
Use the browser console, or close other serial clients and run the
one-second [60-2 example](ardustim/examples/60-2.stim) from the same
directory in a Python 3.9+ virtual environment. Replace `COM7` with the
simulator's USB-to-UART port.

```text
python -m pip install -r requirements.txt
python replay.py examples/60-2.stim --port COM7
```

Without a board, [run the host tests and reproduce the plots](docs/waveforms.md#reproduce-the-plots).

## Guides

| Guide | Use it to |
|---|---|
| [Getting started](docs/getting-started.md) | Install tools, choose the right board, upload and check the first run. |
| [Wiring](docs/wiring.md) | Locate the GPIOs on both DevKits and identify the legacy AVR diagrams. |
| [Serial protocol](docs/serial-protocol.md) | Exchange the desktop settings packet or control the ESP32 from a terminal. |
| [Scenario scripting](docs/scenario-scripting.md) | Follow the 60-2 and 36-1 examples step by step and write new tests. |
| [Simulated waveforms](docs/waveforms.md) | Compare each fault with a clean period and check the expected edge counts. |
| [Hardware validation](docs/hardware-validation.md) | Capture with nanoDLA and measure timing, skew and recovery independently. |

**Migrating from 1.2.1:** reselect the wheel by name. The [upstream
catalog](https://github.com/speeduino/Ardu-Stim/tree/51f624a9ae369035211952862befe099c2b93a58)
adds Jeep four-cylinder at ID 58. Jeep six-cylinder, BMW N20, Viper and
36-2 with one cam are now 59-62. GM 40-tooth transmission output speed
is 63. The [36-1](ardustim/examples/36-1.stim) and 60-2 example IDs are unchanged.

## Origin and license

David J. Andruczyk wrote [Ardu-Stim](https://gitlab.com/libreems-suite/ardu-stim).
This independent fork builds on [Speeduino's version](https://github.com/speeduino/Ardu-Stim).
Modified by tomazcebul on 2026-12-20: ESP32 and ESP32-S3 firmware,
scripted scenarios, serial replay, desktop compression packet correction,
tests and CI. No upstream endorsement is implied.

The firmware, [browser console](UI/package.json) and new bench tools are
licensed under the [GNU GPL version 3](LICENSE) or later, without warranty.
The original Electron application is preserved in [legacy/desktop](legacy/desktop).
Its [package metadata](legacy/desktop/package.json) declares GPL v3.
Third-party components retain their own terms. The bundled tools in
`legacy/desktop/bin` and `legacy/desktop/firmwares/nano.hex` are unchanged
from upstream and are for AVR only. Before redistributing a binary package,
verify its component licenses, notices and corresponding source.
