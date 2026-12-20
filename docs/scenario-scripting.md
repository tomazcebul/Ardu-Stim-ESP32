# Scenario scripting

[Home](../README.md) / [Serial protocol](serial-protocol.md) / Scenarios / [Waveforms](waveforms.md)

Use a script when a fault must occur at the same wheel position on each
run. The [Python client](../ardustim/replay.py) sends all the steps before
it sends `!RUN`. The board then advances the pattern without relying on USB
message timing. Scripts are finite and are not stored in flash.

The [browser editor](getting-started.md#preview) imports and exports the
same `.stim` files. Import validates the entire file without sending
anything. Export writes commands only, without comments. Selecting a step
previews its first period; the speed profile lets you inspect later periods
within a ramp. The editor offers only valid crank slots for MISS and EXTRA.

## Step fields

Save printable ASCII text with one `!BEGIN` followed by 1-32 `!STEP` lines.
Blank lines and text after `#` are ignored by the client. Keep each command
within 95 characters. Do **not** put `!RUN`, `!STATUS` or `!STOP` in the
file; the client handles them.

```text
!BEGIN wheel startRPM
!STEP periods endRPM cam1 cam2 [action argument]
```

| Field | Meaning |
|---|---|
| `wheel` | Zero-based catalog ID. Check the [wheel list](serial-protocol.md#desktop-protocol) before using an old ID. The wheel stays fixed for the script. |
| `startRPM`, `endRPM` | Integers from 10 to 10000. Each step starts at the preceding endpoint. Repeat that RPM to hold speed. |
| `periods` | 1-65535 complete passes through the selected table. A period can be 360 or 720 crank degrees. Both examples use 720. |
| `cam1`, `cam2` | Independent signed offsets in **slots**, not teeth or degrees. Positive advances, negative retards. Magnitude must be less than one period. Zero restores the original position. |
| `action argument` | Optional. At most one action per step, repeated in every period of that step. |

A slot is one table entry. `P1` means the first **period**, while `S0`
means the first **slot** in any period. Every step starts at S0. Cam offsets
are absolute relative to the original pattern, not cumulative. They wrap
within a period and change abruptly at step boundaries; a pulse crossing
a boundary can change width. Crank and SYNC are not shifted.

| Action | What the generator does | MARK |
|---|---|---|
| None | Use original crank and the specified cam offsets. | Low |
| `DROP mask` | Force selected outputs low. Combine crank = 1, Cam 1 = 2 and Cam 2 = 4 by addition. Valid masks are 1-7. | High for the entire step |
| `MISS slot` | Suppress one complete crank high pulse. The slot must be a rising edge, and the pulse must not wrap past the last slot. | High while the pulse is omitted |
| `EXTRA slot` | Insert a one-slot crank high. The original slot and both neighbors, including across wrap, must be low. | High for the inserted slot |
| `MARK slot` | Leave the pattern unchanged and mark one slot. | High for that slot |

A ramp is linear in **slot index**, not wall-clock time. For `N` slots,
the generator distributes the integer RPM change over `N - 1` intervals.
The first and last slots use the requested endpoints. Upward ramps spend
more time near the low end because slower slots last longer. Pot position
and compression settings do not change script speed.

## 60-2 with cam

Start with [60-2.stim](../ardustim/examples/60-2.stim). Wheel 4 uses 240
slots per 720 degrees, so a slot is 3 crank degrees. At 3,000 RPM one period
is 40 ms and one slot is about 166.7 us. Each ordinary period has 116 crank
rises and one Cam 1 rise at S191. Cam 2 stays low.

| Periods | Start from first SYNC | Step | Expected observation |
|---|---:|---|---|
| P1-10 | 0 ms | `!STEP 10 3000 0 0` | Establish the reference pattern for ten periods. |
| P11 | 400 ms | `!STEP 1 3000 0 0 DROP 1` | No crank pulses for 40 ms. Cam 1 and SYNC continue. |
| P12-15 | 440 ms | `!STEP 4 3000 0 0` | Restore crank, including the normal two missing positions per revolution. |
| P16 | 600 ms | `!STEP 1 3000 0 0 MISS 16` | Remove the normal rising edge at S16. |
| P17 | 640 ms | `!STEP 1 3000 0 0 EXTRA 117` | Insert a pulse at S117 inside the first gap. |
| P18-21 | 680 ms | `!STEP 4 3000 -2 0` | Retard Cam 1 by 6 crank degrees, from S191 to S193. |
| P22-25 | 840 ms | `!STEP 4 3000 0 0` | Restore Cam 1 to S191. Finish at 1,000 ms. |

`DROP 1` is a channel mask, whereas `MISS 16` and `EXTRA 117` are slot
indices. Neither edits the stored wheel. The [60-2 plots](waveforms.md#60-2-at-3000-rpm)
show the three different MARK intervals and the cam shift.

## 36-1 with cam

[36-1.stim](../ardustim/examples/36-1.stim) selects wheel 28, **36-1 crank
with second trigger on teeth 33-34**, not the crank-only 36-1 pattern.
Its 144 slots span 720 degrees, or 5 crank degrees per slot. A normal
period has 70 crank rises and Cam 1 high during S64-S67.

| Periods | Step | Expected observation |
|---|---|---|
| P1-10 | `!STEP 10 1000 0 0` | Ten 120 ms periods at 1,000 RPM. |
| P11-70 | `!STEP 60 6500 0 0` | Accelerate to 6,500 RPM over 8,640 slots. |
| P71-74 | `!STEP 4 6500 2 0` | Advance Cam 1 by 10 crank degrees. Its rise moves to S62. |
| P75 | `!STEP 1 6500 2 0 MISS 4` | Omit the S4 crank pulse while retaining the cam advance. |
| P76 | `!STEP 1 6500 2 0 EXTRA 70` | Add a pulse in the first missing-tooth gap. |
| P77-78 | `!STEP 2 6500 0 0 DROP 2` | Suppress Cam 1. MARK stays high across both periods. |
| P79-82 | `!STEP 4 6500 0 0` | Restore Cam 1 at its original phase. |
| P83-142 | `!STEP 60 1000 0 0` | Decelerate back to 1,000 RPM. |
| P143 | `!STEP 1 1000 0 0 MARK 0` | MARK coincides with SYNC for one slot. No signal is suppressed. |

The missing and extra teeth cancel in the total crank count. A count alone
would miss both faults. Compare the [marked windows](waveforms.md#36-1-with-speed-ramps)
and the immediately following clean periods.
