# Simulated waveforms

[Home](../README.md) / [Scenarios](scenario-scripting.md) / Waveforms / [Hardware validation](hardware-validation.md)

**These are simulated logic levels, not hardware captures.** The native
[test harness](../ardustim/test/bench_test.cpp) reads the two example files
through the firmware [console](../ardustim/ardustim/console.cpp) and records
each frame returned by the [generator](../ardustim/ardustim/bench.cpp).
The plots show the intervals it requests, without interrupt latency,
GPIO skew, voltage thresholds or analyzer sampling error.

## Reading a plot

- `P` numbers start at 1. `S` numbers start at 0 in each period. Each
  panel shows **16 slots**, not the whole period. Time labels are
  milliseconds from that period's SYNC, rounded to three decimal places.
- Solid traces show the selected period. Gray dashes show a clean period
  from the same replay at the same speed. Each pair is aligned at the
  first displayed slot. Identical traces overlap.
- SYNC identifies slot zero. MARK identifies the scripted change, not
  the controller's detection of it. Cam 2 stays low in both examples.

## 60-2 at 3000 RPM

[Scenario and timeline](scenario-scripting.md#60-2-with-cam) / [Open SVG](60-2.svg)

![Simulated 60-2 signals: loss of crank in P11, missing S16 in P16, inserted S117 in P17 and a two-slot cam retard in P18.](60-2.svg)

At P11 the first 16 slots show crank low and MARK high. This continues for
the full 40 ms period. The single-slot faults in P16 and P17 start about
602.667 ms and 659.500 ms after the **first** SYNC. In P18 the Cam 1
rise moves from 31.833 to 32.167 ms relative to the **current** SYNC.
The shift is two slots, about 333.3 us. It does not assert MARK.

## 36-1 with speed ramps

[Scenario and timeline](scenario-scripting.md#36-1-with-cam) / [Open SVG](36-1.svg)

![Simulated 36-1 signals: one pulse removed in P75, one inserted in P76, cam suppressed in P77 and a marker-only pulse in P143.](36-1.svg)

P75-P77 are at 6,500 RPM. The two short MARK pulses start about 3.725467 s
and 3.752390 s after the first SYNC. The longer Cam 1 dropout lasts from
about 3.761878 to 3.798801 s. P143 is back at 1,000 RPM: its first slot
lasts about 833.3 us, compared with 128.2 us at 6,500 RPM.

## Whole-run checks

Count low-to-high transitions from idle. Elapsed time runs from the first
slot start through the **end** of the final slot, not from the serial write
or to the last visible edge.

| Script | Slots | Scheduled duration | SYNC | Crank | Cam 1 | Cam 2 | MARK |
|---|---:|---:|---:|---:|---:|---:|---:|
| [60-2](../ardustim/examples/60-2.stim) | 6000 | 1.0000000 s | 25 | 2784 | 25 | 0 | 3 |
| [36-1](../ardustim/examples/36-1.stim) | 20592 | 6.4426481 s | 143 | 10010 | 141 | 0 | 4 |

For 60-2, `(25 - 1) * 116 - 1 + 1 = 2784` crank rises. For 36-1,
`143 * 70 - 1 + 1 = 10010`. Two muted cam periods give `143 - 2 = 141`
Cam 1 rises but just one continuous MARK pulse for that dropout.

The ESP32 timer requests 10 MHz. Ideal slot duration in seconds is
`wheel_degrees / (6 * RPM * wheel_max_edges)`. The generator carries the
fractional tick remainder across slots. The 100 ns tick is not a measured
jitter bound.

**AVR comparison:** ESP32 uses the declared span and slot count, not the
legacy prescaler. The upstream scaler differs from
`3 * wheel_max_edges / wheel_degrees` by more than 0.1% for IDs 7, 13,
24, 32, 37-40, 43, 45, 46, 51, 55, 56 and 63. Check the intended geometry
of those wheels independently before using them as references.

## Reproduce the plots

From `ardustim` on a host with GCC and Python 3.9+, without a board:

```sh
g++ -std=c++11 -Wall -Wextra -Werror -Iardustim -x c++ \
  ardustim/ardustim.ino ardustim/bench.cpp ardustim/console.cpp \
  test/bench_test.cpp -o bench_test
./bench_test
python3 test/render_waveforms.py ./bench_test --check
```

Keep assertions enabled. The tests exercise all tables at 1000, 3000,
6500 and 10000 RPM, live controls, serial packets, scripted faults, phase
and ramp timing. `--check` fails if either diagram is missing or stale.
To regenerate both SVGs after an intentional change, omit `--check` and
review the changed windows and counts. The [renderer](../ardustim/test/render_waveforms.py)
uses only the Python standard library.

`./bench_test --trace` writes CSV to standard output: `scenario`, `clock_hz`,
`ticks` (duration of this slot) and `levels` (bit mask: crank 1, Cam 1
2, Cam 2 4, SYNC 8, MARK 16). Sum preceding tick counts and divide by
`clock_hz` to locate a slot start. This export is a reference for comparing
captures; it is not an independent test of the firmware algorithm.
