# Wiring the ESP32 bench generator

[Home](../README.md) / [Getting started](getting-started.md) / Wiring / [Hardware validation](hardware-validation.md)

Use an isolated **3.3 V logic bench**. Start with the analyzer alone.
Never connect the GPIOs directly to a vehicle harness, CAN bus, inductive
pickup, injector, coil or power driver. A 5 V USB supply does not make
an ESP32 GPIO a 5 V input.

## Find the right header

**Match the printed labels, not just the pin count.** The two classic
ESP32 layouts use the same firmware GPIOs but different header positions.
For 19 or 22 contacts per side, use the [Espressif layouts](#espressif-devkitc-layouts).

### Classic ESP32 with 15 contacts per side

Component side up, **Micro-USB on the left**, antenna on the right.
Count from the USB end of each row, starting at 1. These are positions
in the drawing, not connector numbers assigned by the manufacturer.
Check for `VIN` above `3V3` at the USB end and `EN` above `D23` at the
antenna end. This layout was read from the board silkscreen, not measured.

![30-pin ESP32 with USB on the left. All five outputs are on the lower row. D34 is on the upper row.](pinout-30.svg)

[Full-size drawing](pinout-30.svg) / [Editable Excalidraw source](pinout-30.excalidraw)

| Signal | Printed label | Position from left | Analyzer |
|---|---|---|---|
| Crank | D18 | Lower 9 | CH0 |
| Cam 1 | D19 | Lower 10 | CH1 |
| Cam 2 | D21 | Lower 11 | CH2 |
| SYNC | D22 | Lower 14 | CH3 |
| MARK | D23 | Lower 15 | CH4 |
| Reference | GND | Lower 2 | GND |
| Optional pot wiper | D34 | Upper 12 | Not needed |

Leave `RX0` and `TX0` between D21 and D22 free for the USB serial bridge.
For pot mode only, `3V3` is lower 1. Do not use `VIN` for the pot. Use
the [classic build](getting-started.md#2-build-for-the-fitted-module)
and the [connection checks](#connect-and-check) below.

### Espressif DevKitC layouts

For these two drawings, the antenna is at the top and USB at the bottom.
GPIO numbers identify signals; header positions identify contacts.
For example, on DevKitC V4 GPIO18 is the ninth contact on J3, not pin 18.

![Component-side maps of the 38-pin classic ESP32 and 44-pin S3. The table below lists the same GPIOs and header positions.](pinouts.svg)

[Full-size drawing](pinouts.svg) / [Editable Excalidraw source](pinouts.excalidraw)

| Signal | Direction at simulator | ESP32-DevKitC V4, WROOM-32 | ESP32-S3-DevKitC-1 v1.1 | Analyzer |
|---|---|---|---|---|
| Crank | Out | GPIO18 / J3-9 | GPIO4 / J1-4 | CH0 |
| Cam 1 | Out | GPIO19 / J3-8 | GPIO6 / J1-6 | CH1 |
| Cam 2 | Out | GPIO21 / J3-6 | GPIO7 / J1-7 | CH2 |
| SYNC | Out | GPIO22 / J3-3 | GPIO8 / J1-12 | CH3 |
| MARK | Out | GPIO23 / J3-2 | GPIO9 / J1-15 | CH4 |
| Pot wiper | In, ADC1 | GPIO34 / J2-5 | GPIO1 / J3-4 | Not needed |
| 3V3 | Board supply for optional pot | J2-1 | J1-1 | Do not connect |
| GND | Reference | J3-1 | J3-1 | GND |

Assignments come from [the ESP32 driver](../ardustim/ardustim/esp32.cpp).
Header positions follow Espressif's [classic DevKitC V4](https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32/esp32-devkitc/user_guide.html)
and [S3 DevKitC-1 v1.1](https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32s3/esp32-s3-devkitc-1/user_guide_v1.1.html)
guides. The mapping is provisional until verified on the fitted boards.

## Connect and check

1. With power off, identify the signal ground, the five outputs and the
   analyzer's input ratings. Use short leads. Connect the analyzer reference
   only within the same non-isolated logic domain. Do not bridge isolation
   barriers or connect power rails between boards.
2. If using pot mode, connect the two ends of a potentiometer to the
   simulator's own 3V3 and GND and its wiper to the indicated ADC1 pin.
   Never use 5 V or leave the selected ADC input floating. Classic GPIO34
   is input-only. No pot is needed for scripts or fixed RPM.
3. Keep reset strapping pins free of external pulls. On the classic part
   these are GPIO0, 2, 5, 12 and 15; on S3 they are GPIO0, 3, 45 and 46.
   See section 3 of the [ESP32](https://www.espressif.com/sites/default/files/documentation/esp32_datasheet_en.pdf)
   and [ESP32-S3](https://www.espressif.com/sites/default/files/documentation/esp32-s3_datasheet_en.pdf)
   data sheets.
4. Power the generator over USB. Outputs are driven low after firmware
   initialization. Do not assume a defined level during reset. Verify low,
   high, overshoot and reset behavior before connecting another receiver.
   Check its input thresholds and pull-ups, including either board powered
   down. Use suitable level translation if compatibility is not established.

SYNC is high for slot zero of each table period, **not necessarily TDC**.
MARK identifies the requested action, not the receiver's fault response.
Both example wheels leave Cam 2 low. See [the simulated waveforms](waveforms.md)
before diagnosing an apparently missing pulse.

## Legacy AVR references only

The original Nano/Uno use D8, D9 and D10 for crank and cams; Mega uses
D53, D52 and D51. The optional AVR pot input is A0. The following assets
are retained for the [upstream AVR workflow](https://github.com/speeduino/Ardu-Stim/blob/51f624a9ae369035211952862befe099c2b93a58/README.md).
**Neither the wiring nor the uploader applies to ESP32.**

- [Nano to Speeduino wiring](legacy/nano-v0.4-wiring.png)
- [Uno and Mega wiring](legacy/uno-v04-wiring.png)
- [Legacy desktop demo](legacy/demo.gif)
- [Nano-only firmware upload screenshot](legacy/nano-only-upload-firmware.png)
