# Ardu-Stim ESP32

[Firmware and host checks](https://github.com/tomazcebul/Ardu-Stim-ESP32/actions/workflows/firmware.yml)
| [License](LICENSE)
| [Upstream project](https://github.com/speeduino/Ardu-Stim)

Generate crank and cam signals on an ESP32 or ESP32-S3 for ECU bench
testing. Use the Ardu-Stim desktop protocol for live RPM control or load
a repeatable sequence of ramps, missing and extra teeth, signal loss and
cam phase changes. SYNC and MARK outputs let a logic analyzer correlate
the stimulus with the controller's response.

**Experimental.** Both ESP32 targets build and the host tests exercise all
64 patterns. GPIO levels, jitter, output skew and operation with a physical
ECU have not been verified. This fork does not ship an ESP32 binary release.

1. Check the [3.3 V pin map](#esp32-bench-generator) for your board.
2. [Build the firmware](#build-and-desktop-control) from source.
3. [Replay a scenario](#replaying-a-bench-scenario) and compare the capture
   with the [expected edge counts](#verification-and-limits).

## ESP32 bench generator

Use only on an isolated logic-level test bench. Do not connect to a running
engine, vehicle bus, power drivers or live loads. These provisional maps use
**3.3 V GPIOs**, not 5 V inputs. Check the board revision, pull-ups, receiver
thresholds, power sequencing and ground reference before connecting.

| PlatformIO environment | Crank | Cam 1 | Cam 2 | SYNC | MARK | Optional pot (ADC1) |
|---|---:|---:|---:|---:|---:|---:|
| [esp32dev, WROOM-32](https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32/esp32-devkitc/user_guide.html) | 18 | 19 | 21 | 22 | 23 | 34 |
| [esp32-s3-devkitc-1, N8](https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32s3/esp32-s3-devkitc-1/user_guide_v1.1.html) | 4 | 6 | 7 | 8 | 9 | 1 |

Numbers are GPIOs, not header positions. The pot wiper must stay between
ground and 3.3 V. Do not use pot mode with a floating input. SYNC is high
for slot zero of every pattern period; it is not necessarily TDC. MARK
is a separate event output. Both use the same timer as crank and cams.

### Build and desktop control

From the [ardustim](ardustim) subdirectory, with PlatformIO Core (tested
with 6.1.19 on Linux):

```text
pio run -e esp32dev -e esp32-s3-devkitc-1
pio run
```

The first command builds the ESP32 images using Espressif32 8.0.0
(Arduino-ESP32 3.3.12). The second builds the original AVR defaults.
Neither uploads. Use separate manual programming for the exact ESP32
board; **do not use the desktop Nano uploader**.

Use the USB-to-UART port at 115200 baud. Live mode uses the desktop
version-2, 18-byte little-endian settings packet and the same 64 patterns
as [upstream at 51f624a](https://github.com/speeduino/Ardu-Stim/tree/51f624a9ae369035211952862befe099c2b93a58).
The three modes are fixed RPM, triangular sweep (microseconds per RPM)
and pot (10-bit ADC, times 16, capped at 9000 RPM). Compression follows
pattern angle. This fork's desktop source writes the dynamic flag to byte
17; upstream 1.2.1 overwrites byte 16 of the offset. Use the corrected
UI for dynamic compression and offsets above 255.

**Migrating from 1.2.1:** select the wheel again by name and check any
scripts using IDs 58-61. The new Jeep four-cylinder pattern is 58. Jeep
six-cylinder, BMW N20, Viper and 36-2 with one cam are now 59-62. GM
40-tooth transmission output speed is 63. Both example IDs are unchanged.

After firmware initialization outputs stay low, even with saved settings.
Sending a full configuration from the GUI starts live operation. Merely
selecting a pattern while idle does not. Zero RPM holds the outputs low.
Wheel or compression changes restart the pattern. Saving settings pauses
generation for an NVS write and restarts a live pattern. Configure and
save before capture. Scripts are never saved to NVS.

### Replaying a bench scenario

Close the desktop app first. With a Python 3.9+ virtual environment and
the simulator's **own** serial port, from `ardustim`:

```powershell
python -m pip install -r .\requirements.txt
python .\replay.py .\examples\36-1.stim --port COM7
python .\replay.py .\examples\60-2.stim --port COM7
```

Replace `COM7` with the actual bench port. The client checks simulator
identity and idle state, loads the whole sequence, starts it once, polls for
completion and requests STOP. The default run timeout is 60 s. A disconnected
host cannot enforce a stop: the board finishes the finite script on its own.

Files contain one `!BEGIN` and 1-32 `!STEP` lines, with optional `#`
comments. For direct serial control, send one ASCII line at a time without
comments and wait for `OK` or `ERR reason` before the next command.

| Command | Meaning |
|---|---|
| `!BEGIN wheel rpm` | Stop output and start loading a script. IDs are zero-based: 28 = 36-1 with second trigger; 4 = 60-2 with cam. Script RPM range is 10-10000. |
| `!STEP periods endRPM cam1 cam2 [action argument]` | Run 1-65535 complete table periods. Ramp from the preceding RPM to `endRPM` in integer RPM, linearly by slot index, **not elapsed time**. Equal endpoints hold speed. |
| `!RUN` | Start the loaded steps at slot zero, independent of USB timing, pot and compression. Outputs go low after the last slot. Repeat after DONE for an identical schedule. |
| `!STATUS` | Returns `OK ESP32-STIM state rpm`. States: IDLE, READY, LIVE, RUNNING, DONE. A missed timer deadline reports `ERR timing`. |
| `!STOP` | Stop and discard the script. Use before switching to the GUI. |
| `!LIVE` | Start the current desktop settings without a GUI write. |

A slot is one entry in the original wheel table. Cam offsets are signed
whole slots, strictly less than one period in magnitude. Positive advances
the cam; negative retards it. Wheel 28 has 5 crank degrees per slot (144
slots per 720 degrees); wheel 4 has 3 (240 per 720). Offsets apply at
each step boundary. Abrupt changes can alter pulse width at the boundary.
Crank is never shifted.

| Optional action | Effect repeated in each period of that step |
|---|---|
| `DROP mask` | Hold selected outputs low. Add crank = 1, cam 1 = 2, cam 2 = 4. MARK stays high throughout the step. |
| `MISS slot` | Omit the entire crank pulse starting at this zero-based rising slot. Reject pulses crossing the period boundary. MARK covers the omitted pulse. |
| `EXTRA slot` | Insert a one-slot crank pulse and MARK inside a gap. This slot and both neighbors must be low on the original crank. |
| `MARK slot` | Raise MARK for one slot without modifying the pattern. |

Omit the action to restore normal signals. Invalid commands, a partial
packet idle for one second or a script error stop output and invalidate
the load. The legacy preview describes the live wheel, not script edits.
Do not mix GUI writes with a loaded script.

### Verification and limits

Run the native tests from `ardustim` using GCC with assertions enabled:

```sh
g++ -std=c++11 -Wall -Wextra -Werror -Iardustim -x c++ ardustim/ardustim.ino ardustim/bench.cpp ardustim/console.cpp test/bench_test.cpp -o bench_test
./bench_test
```

With the replay dependencies installed, run `python -m unittest discover -s test`
from the same directory. The tests simulate serial replies without opening
a port. CI also builds both ESP32 targets and compares the three AVR HEX
images byte for byte against the same upstream catalog. The legacy desktop
workflows are manual and do not package installers on push.

The ESP32 generator uses a 10 MHz GPTimer with absolute alarms and a
fractional tick remainder. Slot time in seconds is
`wheel_degrees / (6 * rpm * wheel_max_edges)`. This preserves the table
states and declared span rather than AVR prescaler rounding. The AVR
scaler differs from `3 * wheel_max_edges / wheel_degrees` by more than
0.1% on IDs 7, 13, 24, 32, 37-40, 43, 45, 46, 51, 55, 56 and 63. Verify the
intended wheel geometry independently before relying on those patterns.

The native tests check all tables at 1000, 3000, 6500 and 10000 RPM,
the live controls, GUI packets, fault positions, phase and ramp timing.
Expected rising edges for one complete replay, starting from low:

| Scenario | SYNC | Crank | Cam 1 | MARK |
|---|---:|---:|---:|---:|
| [36-1](ardustim/examples/36-1.stim) | 143 | 10010 | 141 | 4 |
| [60-2](ardustim/examples/60-2.stim) | 25 | 2784 | 25 | 3 |

These are requested transitions, **not measured GPIO timing**. A timer tick
is not a jitter guarantee. Failure to schedule the next slot in time stops
the outputs rather than emitting catch-up edges.

For an eight-channel capture use crank, both cams, SYNC and MARK, leaving
three channels for the device under test. Check pulse counts, missing-tooth
gaps, phase shifts and marker positions. Measure maximum timing error and
output skew with serial traffic active. Reject incomplete captures. Verify
ADC behavior, persistence and the physical desktop connection on each board.

## AVR and desktop application

The original AVR path is still available. Crank, cam 1 and cam 2 use
D8, D9 and D10 on Nano/Uno or D53, D52 and D51 on Mega. The optional
pot input is A0. See the [upstream AVR instructions](https://github.com/speeduino/Ardu-Stim/blob/51f624a9ae369035211952862befe099c2b93a58/README.md).
Do not use the AVR wiring diagram for a 3.3 V board.

For the corrected desktop application, install Node.js, npm, Python and
the native build tools required by Electron. From the root of this fork:

```text
cd UI
npm ci
npm start
```

## Origin and license

David J. Andruczyk wrote [Ardu-Stim](https://gitlab.com/libreems-suite/ardu-stim).
This independent fork builds on [Speeduino's version](https://github.com/speeduino/Ardu-Stim).
Modified by tomazcebul on 2026-12-20: ESP32 and ESP32-S3 firmware,
scripted scenarios, serial replay, desktop compression packet correction,
tests and CI. No upstream endorsement is implied.

The firmware and new bench tools are licensed under the [GNU GPL version 3](LICENSE)
or later, without warranty. The desktop [package metadata](UI/package.json)
declares GPL v3. Third-party components retain their own terms. The bundled
AVR upload tools in `UI/bin` and `UI/firmwares/nano.hex` are unchanged
from upstream, not ESP32 builds. Before redistributing a binary package,
verify its component licenses, notices and corresponding source.
