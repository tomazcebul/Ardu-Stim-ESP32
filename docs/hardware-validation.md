# Hardware validation with nanoDLA v1.2

[Home](../README.md) / [Wiring](wiring.md) / [Simulated waveforms](waveforms.md) / Hardware validation

**Status: not run on hardware.** This procedure checks a generator on a
logic-level bench. It does not qualify an ECU, injector, ignition system
or engine. Run it separately for the classic ESP32 and ESP32-S3.

## Before connecting

1. Record the Git revision, PlatformIO environment, board revision, sample
   rate, analyzer channel map and scenario file. Decide the allowed speed
   error, edge timing error, channel skew and capture uncertainty **before**
   judging timing. No universal timing tolerance has been established.
2. Disconnect the receiver and all loads. Check [pin assignments and
   grounding](wiring.md) with power off. Use high-impedance logic inputs,
   not a vehicle harness. Verify reset and steady-state levels and overshoot
   with an appropriately rated oscilloscope before attaching the analyzer.
3. The [nanoDLA manual](https://github.com/wuxx/nanoDLA/blob/a30f61bddf5f5d62ee6d97231939aa2e83a85c5a/README_en.md)
   specifies eight simultaneous channels, up to 24 MS/s, low from -0.5
   to 0.8 V and high from 2.0 to 5.25 V. These are **analyzer** limits.
   They do not make ESP32 inputs 5 V tolerant. Never probe power outputs
   or flyback signals with it.
4. In PulseView select `fx2lafw` on a high-speed USB connection. On Windows,
   follow the manual's WinUSB instructions for the analyzer only, not the
   simulator's serial bridge. Check that the selected rate and record
   length are sustainable without gaps.

## Capture

| CH0 | CH1 | CH2 | CH3 | CH4 | CH5-CH7 |
|---|---|---|---|---|---|
| Crank | Cam 1 | Cam 2 | SYNC | MARK | Leave unused initially |

Start at 4 MS/s if available. This gives 250 ns per sample. At 6,500 RPM
that is `6 * 6500 / 4000000 = 0.00975` crank degrees per sample. The
24 MS/s maximum gives 41.7 ns per sample. Neither figure includes clock
error, edge thresholds or channel skew. Measure the analyzer's relative
skew on a common test edge before assessing skew between different outputs.

1. Disconnect the browser console and close all serial monitors. Arm the analyzer with a low
   baseline before the run. If using a trigger, use the first SYNC rise
   with pre-trigger history, not MARK: the first fault occurs later.
2. In another terminal, from `ardustim`, run **one** scenario, replacing
   `COM7` with the simulator port. Opening it can reset the board. Allow
   for two seconds of client startup, script loading, the full replay and
   a low tail. Check that reset activity did not trigger the wrong record.

   ```powershell
   python replay.py examples\60-2.stim --port COM7
   ```

3. Save the raw session and terminal result. Repeat with `36-1.stim` and
   a fresh capture. The [scheduled durations](waveforms.md#whole-run-checks)
   are 1.0000000 s and 6.4426481 s respectively. Repeat each run under
   the same conditions before changing the load.

For scripted capture, use [sigrok-cli](https://manpages.debian.org/stable/sigrok-cli/sigrok-cli.1.en.html)
instead of PulseView. Check available rates first. This example records
15 seconds from acquisition start, so launch replay promptly in the other
terminal. Use a new output name for every run and keep captures out of Git.

```text
sigrok-cli -d fx2lafw --show
sigrok-cli -d fx2lafw --config samplerate=4000000 --time 15s -o bench-60-2.sr
```

## Evaluate the recording

Align on the first valid SYNC, not a host timestamp. For a sample index
`i`, time since this reference is `(i - first_sync_index) / sample_rate`.
Compare each edge with the same signal and polarity in the same period.
Do not realign every tooth: that would hide accumulated phase drift.

| Check | Required evidence |
|---|---|
| Capture integrity | Baseline, full replay and idle tail, no USB overruns, lost samples, clipping, reset or firmware error. Reject incomplete recordings and repeat. |
| Counts and order | Match the [whole-run counts](waveforms.md#whole-run-checks) exactly. No unexpected starts or extra transitions. Verify both edges of each pulse, not just totals. |
| Crank faults | For [60-2](scenario-scripting.md#60-2-with-cam), check the full P11 dropout, S16 in P16 and S117 in P17. A missed and added tooth can cancel in the count. |
| Cam phase and recovery | Compare P18 with P22 on 60-2. Check advance at P71, loss at P77-78 and restoration at P79 on [36-1](scenario-scripting.md#36-1-with-cam). |
| Timing | At constant speed check consecutive SYNC periods against `120 / RPM` seconds for these 720-degree wheels. Compare both edges, widths and simultaneous signal skew against predeclared limits, including measurement uncertainty. Use the per-slot trace for ramps. |
| Shutdown | Verify outputs stay low after initialization, after DONE and after a deliberate `!STOP` during a separate run. No later pulse may come from the discarded script. |

For each board also test fixed RPM, a bidirectional sweep, pot control
with a connected wiper, both cams on a suitable dual-cam wheel and NVS
save/reboot. Configuration should survive reboot without automatically
starting output. Repeat timing tests with serial traffic active, using
one client and read-only status queries during a script.

Record the worst signed edge errors, minimum and maximum widths, maximum
skew, counts, fault locations, dropped-sample status and pass/fail per
check. If limits or measurement accuracy are unknown, report timing as
**inconclusive**. A `DONE` reply, a simulated plot or a passing CI run
cannot substitute for a recording.
