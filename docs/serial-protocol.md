# ESP32 serial protocol

[Home](../README.md) / [Getting started](getting-started.md) / Serial protocol / [Scenario scripting](scenario-scripting.md)

Use the simulator's USB-to-UART port at **115200 baud, 8 data bits, no
parity, one stop bit, no flow control**. One host owns the port. The
[console](../ardustim/ardustim/console.cpp) accepts the Ardu-Stim desktop
protocol and the ESP32-only line commands below. Do not interleave clients.

## ESP32 line commands

Send a printable ASCII command beginning with `!`, at most 95 characters
including `!`, then CR, LF or CRLF. Use uppercase names, space-separated
arguments and decimal integers. Wait for the reply before sending the next
command. Each reply ends in CRLF. Successful commands return `OK`, except
for `!STATUS`. File comments are stripped by the Python client, not the board.

| Command | Effect |
|---|---|
| `!STATUS` | Return `OK ESP32-STIM state rpm`, for example `OK ESP32-STIM IDLE 0`. RPM is the last generated value, not an external measurement. |
| `!BEGIN wheel rpm` | Stop any output, discard the previous script and select a zero-based wheel ID and starting RPM (10-10000). Enter READY. |
| `!STEP periods endRPM cam1 cam2 [action argument]` | Append one [validated segment](scenario-scripting.md#step-fields) in READY. Maximum 32. Does not start generation. |
| `!RUN` | Start a nonempty script at slot zero. RUNNING changes to DONE after the last interval. Outputs go low; `!RUN` can replay the same load from DONE. |
| `!STOP` | Drive outputs low, discard the load and enter IDLE. Saved live settings are not erased. |
| `!LIVE` | Start the current live settings. Issue `!STOP` first if a script is loaded. |

READY also covers an empty load immediately after `!BEGIN`. To edit a
completed script, begin a new one. No completion line is sent spontaneously:
poll `!STATUS`. The [Python client](../ardustim/replay.py) accepts only
`IDLE 0` or `DONE 0` at connection and sends `!STOP` after replay.
The [browser console](getting-started.md#browser-console) uses `!STATUS`,
`n`, `L` and `C` on connection. It can inspect an active generator without
sending a start command. Its [serial client](../UI/src/serial.ts) serializes
uploads and polling. Stop cancels the remaining upload and checks for
`IDLE 0` after the acknowledgement. A failed exchange invalidates the
session. Reconnect only after checking the board.

## Desktop protocol

The first byte is the ASCII command. **No terminator** is required. Payloads
are raw bytes, even if a byte equals `!`, CR or LF. Text replies use CRLF.
Commands marked "none" have no success reply. The desktop protocol does not
acknowledge physical edge execution.

| Command | Payload | Successful reply or effect |
|---|---|---|
| `C` | None | Exactly 18 binary configuration bytes, no CRLF. |
| `c` | Configuration bytes 1-17 | None. Replace live settings and start live mode. |
| `n` | None | Decimal number of patterns, currently 64. |
| `L` | None | One name per line in ID order, no leading count. |
| `N` | None | Current live wheel ID in decimal. |
| `S` | One binary ID byte | None. Select live wheel. This alone does not start an idle generator. |
| `X` | None | Select next wheel with wraparound and return its name. |
| `p` | None | Decimal slots per live pattern period. |
| `P` | None | One comma-separated line of decimal slot masks, then one line with 360 or 720 crank degrees. |
| `R` | None | Current generated RPM in decimal, zero when not armed. |
| `r` | Three little-endian 16-bit values: low RPM, high RPM, microseconds per RPM | None. Update limits and start sweep mode. |
| `s` | None | None. Save live settings to NVS. This interrupts and restarts an active live pattern. |
| `a` | None | None. Compatibility no-op. |

`P` describes the original table: crank = 1, Cam 1 = 2, Cam 2 = 4.
Add bits for simultaneous highs. It does not contain script edits, SYNC
or MARK. Reads such as `C`, `N` and `P` still describe the live selection
while a script is loaded. A desktop write during a script is an error.

### Version 2 configuration

Offsets are zero-based. Two-byte integers are unsigned, least significant
byte first. See [configTable](../ardustim/ardustim/globals.h),
[validation](../ardustim/ardustim/bench.cpp), [browser serializer](../UI/src/settings.ts)
and [legacy desktop serializer](../legacy/desktop/renderer.js).

| Offset | Field | Accepted values |
|---|---|---|
| 0 | Version on read | `2`. For a write, replace this byte with ASCII `c` (`0x63`). |
| 1 | Wheel | 0-63 for this catalog. Read `n` and `L` rather than assuming IDs across versions. |
| 2 | Mode | 0 sweep, 1 fixed, 2 pot. |
| 3-4 | Fixed RPM | 0-10000. |
| 5-6, 7-8 | Low and high RPM | `0 <= low < high <= 10000`. |
| 9-10 | Sweep interval | 200-10000 microseconds per RPM. |
| 11 | Enable compression | 0 or 1. |
| 12 | Compression type | When enabled: 1, 3, 4 or 5 for two, four, six or eight cylinders respectively. |
| 13-14 | Compression limit | 0-1000 RPM; at least 20 when enabled. |
| 15-16 | Compression offset | 0-359 crank degrees. Independent of script cam phase. |
| 17 | Dynamic amplitude | 0 or 1. Upstream 1.2.1 writes this to byte 16, overwriting the high offset byte. Use the corrected UI. |

Example **hexadecimal rendering** of a complete write for wheel 4,
fixed 3,000 RPM, compression off. Send 18 bytes, not the printed hex:

```text
63 04 01 b8 0b fa 00 a0 0f e8 03 00 03 90 01 00 00 00
```

Read back with `C`: expect `02` followed by the same 17 payload bytes.
Even in fixed mode, supply valid sweep limits and interval.

## Live mode

Boot restores valid settings but leaves outputs idle. Without saved settings
the default is wheel 28, fixed RPM zero. A valid `c`, `r` or `!LIVE` starts
LIVE. The sweep starts at the lower bound and reverses at each end. Pot
mode uses `min(9000, 16 * ADC)` for a 10-bit reading. Zero holds outputs low
even if status still says LIVE. Changing the wheel or compression settings
restarts the pattern. Configure and save before recording.

Compression subtracts an angle-dependent modifier at or below the configured
RPM limit. Dynamic amplitude scales it by base RPM divided by the limit.
If the modifier would reach or exceed base RPM it is not subtracted.
Scripts bypass pot, sweep and compression.

## Errors

Console errors return `ERR reason`, stop generation and invalidate the
script. Treat an interrupted run as unusable. Fix the cause, confirm `IDLE`
and reload from `!BEGIN`. A partial packet or line idle for one second
times out. A complete script does not require a periodic host heartbeat.

| Reasons | Check |
|---|---|
| `line`, `command`, `arguments`, `timeout` | Framing, printable characters, argument count, packet length and inter-byte delay. |
| `wheel`, `rpm`, `periods`, `phase`, `script-full` | Catalog ID, ranges and number of steps. |
| `fault`, `drop-mask`, `slot`, `not-crank-rise`, `pulse-wraps`, `not-isolated-gap` | Compare the requested action with the unmodified wheel slots. |
| `begin-first`, `empty-script`, `already-running`, `stop-script-first` | Check state before issuing another command. |
| `config`, `sweep`, `stored-config`, `save`, `nvs` | Check the packet, saved data and flash storage. `ERR nvs` can also appear at startup if storage cannot open. |
| `timer`, `timing` | Timer arming failed or the next deadline was missed. The latter stops output and is reported on `!STATUS` or `R`. Review the capture before retrying. |
