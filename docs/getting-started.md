# Getting started

[Home](../README.md) / Getting started / [Wiring](wiring.md)

Start with the ESP32 on USB and **nothing connected to its GPIOs**. The
first check is a finite, one-second 60-2 replay. A successful reply proves
that the firmware finished the script, not that the pins switched on time.
For a PC-only check, try the console below or [run the host tests](waveforms.md#reproduce-the-plots).

## Browser console

[Build the standalone file](../README.md#try-it-without-hardware) and open
`UI/dist/Ardu-Stim.html`, not the development entry `UI/index.html`.
The console runs from disk in desktop Chrome or Edge on Windows, Linux or
macOS. [Web Serial](https://developer.chrome.com/docs/capabilities/serial)
requires a supported browser, a secure context and permission to open the
selected port. If serial access is unavailable, the preview still works.

### Preview

- **Live control** starts with a simulated 60-2 pattern at 3,000 RPM.
  Enter an RPM, drag the slider or choose sweep or potentiometer mode.
  The ADC slider simulates the input; it does not set a voltage or write
  an ADC value to the board. Sweep and pot show one period at the indicated
  base speed. Compression can change the speed within that period.
- The wheel spans one full 360 or 720 degree table. The outer teeth show
  crank highs; the inner two tracks show Cam 1 and Cam 2. Click the wheel
  or point at the plot to inspect a slot. Use the arrow keys to move one
  slot, switch between **Angle** and **Time**, or zoom in on a gap.
- **Scenarios** opens the [60-2 example](scenario-scripting.md#60-2-with-cam).
  Select a row to edit it, or scrub the speed profile to inspect a period.
  The profile's horizontal axis counts periods, not seconds. Shaded bands
  mark steps with actions. **Examples** also offers the 36-1 ramp and a
  new, single-step scenario. Export edits before replacing a scenario or
  closing the tab.
- **Play preview** scans one live period in six seconds or advances through
  a scenario at two periods per second. The time axis and scenario duration
  use simulated timer ticks, not playback speed. The plot is never a GPIO
  measurement, even with a board connected.

### USB control

1. First [upload the correct firmware](#3-upload-to-the-simulator). The
   console does not flash a board. Close other serial clients. Choose
   **Connect**, then select the simulator's USB-UART port. Opening can
   reset the board. The console checks identity and all 64 pattern names
   before reading the live settings. Connection does not start output.
2. Select **Pin map** under the plot to match the [board](wiring.md).
   This only labels the GPIOs. The protocol does not identify the chip
   variant. The header reports the firmware state and generated RPM.
3. For live operation, edit the settings, then select **Start output**.
   **Apply changes** updates a running generator. Editing alone sends
   nothing. To store the applied settings, select **Stop**, then **Save**.
   Power cycle and reconnect to verify flash contents.
4. For a script, start from IDLE or DONE and select **Run scenario**.
   The console loads all steps before starting. DONE means that the
   firmware finished the run. Select **Stop** to clear the loaded script
   before switching to live operation.
5. Use **Stop** and check for IDLE before disconnecting. The disconnect
   button also requests a stop. Closing the tab or losing USB does not
   guarantee that outputs stop. On a communication error, verify the
   outputs independently and discard the capture.

### Development checks

From [UI](../UI), `npm test` exercises the model and simulated serial
streams without opening a port. `npm run dev` runs Vite for development.
`npm run build` type-checks the React application and inlines the Parcel
output, styles and license notices. The lockfile pins a compatible parser
for Parcel's JSON source maps. Each command regenerates the catalog from
the [firmware tables](../ardustim/ardustim/wheel_defs.h) and
[registry](../ardustim/ardustim/ardustim.ino). The
[host workflow](../.github/workflows/firmware.yml) compares every preview
slot in both examples against the C++ generator's `--trace` output.

## 1. Install the tools

Use Git, Python 3.9 or newer and [PlatformIO Core](https://docs.platformio.org/en/latest/core/installation/methods/installer-script.html).
The following example uses a project-local virtual environment in PowerShell.
Use an existing virtual environment instead if you already have one.

```powershell
git clone https://github.com/tomazcebul/Ardu-Stim-ESP32.git
cd Ardu-Stim-ESP32\ardustim
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install platformio==6.1.19 -r requirements.txt
pio --version
```

On Linux, change into `Ardu-Stim-ESP32/ardustim`, create the environment
with `python3 -m venv .venv` and activate it with `source .venv/bin/activate`.
The remaining examples assume this same **firmware directory**. It contains
[platformio.ini](../ardustim/platformio.ini) and [replay.py](../ardustim/replay.py).
The first build downloads the framework and toolchains.

## 2. Build for the fitted module

| Hardware | Build only |
|---|---|
| Classic ESP32 DevKit, including the [30-pin layout](wiring.md#classic-esp32-with-15-contacts-per-side) with matching module and flash | `pio run -e esp32dev` |
| ESP32-S3-DevKitC-1, N8 (8 MB flash, no PSRAM) | `pio run -e esp32-s3-devkitc-1` |

These targets use Espressif32 8.0.0 and Arduino-ESP32 3.3.12. The reference
build used PlatformIO Core 6.1.19 on Linux. **Plain `pio run` builds only
the AVR defaults.** Check the environment name and `SUCCESS` in the summary.
The generic `esp32dev` target assumes 4 MB of flash. Neither the number of
header pins nor the USB connector establishes flash size. Check the fitted
module and memory configuration before uploading.

## 3. Upload to the simulator

Use a data cable and the USB-to-UART port. On the S3 reference board this
is the connector marked UART, not the adjacent native USB port. Identify
the simulator with `pio device list` before and after connecting it.
Disconnect the browser console and close serial monitors. **Uploading replaces the selected
board's firmware.** Replace `COM7` with the verified simulator port and
run only the matching command:

```powershell
# Classic ESP32
pio run -e esp32dev -t upload --upload-port COM7

# ESP32-S3 instead
pio run -e esp32-s3-devkitc-1 -t upload --upload-port COM7
```

Do not use **Upload Firmware** in the [legacy desktop app](../legacy/desktop).
It programs an Arduino Nano with AVR firmware. The [PlatformIO command reference](https://docs.platformio.org/en/latest/core/userguide/cmd_run.html)
explains the difference between building and uploading.

### VS Code + PlatformIO IDE (Windows)

The same build and upload can be run from VS Code:

1. Install Git, VS Code and the **PlatformIO IDE** extension. Clone the
   repository, then use **File > Open Folder** to open
   `Ardu-Stim-ESP32\ardustim`, the folder containing `platformio.ini`.
2. In the PlatformIO sidebar, expand **Project Tasks** and select the
   environment matching the fitted board: `esp32dev` for a classic ESP32
   with 4 MB flash, or `esp32-s3-devkitc-1` for the specified ESP32-S3
   DevKitC-1 N8. The first build downloads the platform and toolchain.
3. Run **General > Build** for that environment. Confirm the final summary
   says `SUCCESS`; do not select an AVR environment or rely on the default.
4. Connect the board by its USB-to-UART port. In Device Manager, identify
   its COM port; do not assume it is `COM3`. Close the browser console and
   other serial clients, then select that port in PlatformIO.
5. Run **General > Upload** for the same environment. Upload replaces the
   firmware on the selected board. If it stays at `Connecting...`, hold
   **BOOT** and release it when writing starts. Confirm `Hash of data
   verified` and `SUCCESS` in the output.
6. To verify the firmware, open the [browser console](#usb-control), connect
   to the port and let it check the firmware identity and pattern catalog.
   This check does not start signal output. Keep GPIOs disconnected for the
   first check.

If Windows Application Control blocks a PlatformIO helper, stop and use a
machine or installation approved by the administrator. Do not disable or
bypass the policy.

## 4. Run a first scenario

Use only one serial client at a time. For initial testing, keep GPIOs
disconnected or use only a [verified logic analyzer connection](wiring.md).

```powershell
python replay.py examples\60-2.stim --port COM7
```

The client allows two seconds for reset, checks the `IDLE` or `DONE`
reply, loads the steps and starts the run. The firmware executes 25 pattern
periods at 3,000 RPM. The client then requests `!STOP`. The default 60 s
run timeout excludes initial setup; `--timeout` changes it. Closing the
port or unplugging the PC is **not** a stop command on a separately powered
board. A finite script can finish without the host.

Next try the [36-1 ramp](scenario-scripting.md#36-1-with-cam) with
`python replay.py examples\36-1.stim --port COM7`. For physical evidence,
follow the [capture procedure](hardware-validation.md).

## Live control and troubleshooting

- **Manual check:** use a terminal at 115200 baud, 8N1, no flow control.
  Send `!STATUS` with a newline. Expect `OK ESP32-STIM IDLE 0` after
  initialization. Do not send the desktop's binary commands as typed text.
- **No output after connection:** startup and pattern selection alone leave
  the outputs low. Send a valid live configuration or run a script. Zero
  RPM also holds the outputs low. See [live mode](serial-protocol.md#live-mode).
- **Port busy or missing reply:** verify the UART connector, cable, port
  and firmware target. Disconnect the competing client. Opening a port can
  reset the board. Do not start a new test until the simulator is idle.
- **`ERR` reply:** discard the capture, correct the [reported error](serial-protocol.md#errors)
  and reload the entire scenario. Do not count a partial run as a pass.

For the older AVR desktop workflow, install Node.js, npm, Python and the
native build tools required by Electron. Run `npm ci` and `npm start`
from [legacy/desktop](../legacy/desktop). It does not load ESP32 scripts.
