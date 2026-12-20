// SPDX-License-Identifier: GPL-3.0-or-later
#ifndef __AVR__
#include "bench.h"
#include <string.h>

namespace bench {

static_assert(sizeof(configTable) == 18, "Ardu-Stim v2 wire format changed");

bool decodeConfig(const uint8_t *packet, configTable &result)
{
  // Check the two boolean bytes before reading them as C++ bools.
  if (packet[0] != VERSION || packet[11] > 1 || packet[17] > 1) return false;
  configTable cfg;
  memcpy(&cfg, packet, sizeof(cfg));
  const bool supportedCompression = cfg.compressionType == COMPRESSION_TYPE_2CYL_4STROKE ||
      (cfg.compressionType >= COMPRESSION_TYPE_4CYL_4STROKE &&
       cfg.compressionType <= COMPRESSION_TYPE_8CYL_4STROKE);
  if (cfg.wheel >= MAX_WHEELS || cfg.mode >= MAX_MODES ||
      cfg.fixed_rpm > maxRpm || cfg.sweep_low_rpm >= cfg.sweep_high_rpm ||
      cfg.sweep_high_rpm > maxRpm || cfg.sweep_interval < 200 ||
      cfg.sweep_interval > 10000 || cfg.compressionOffset > 359 ||
      cfg.compressionRPM > 1000 || (cfg.useCompression && (cfg.compressionRPM < 20 ||
      !supportedCompression))) return false;
  result = cfg;
  return true;
}

void SpeedControl::reset(uint32_t now)
{
  last = now;
  position = 0;
}

uint16_t SpeedControl::rpm(const configTable &cfg, uint32_t now, uint16_t adc)
{
  if (cfg.mode == FIXED_RPM) return cfg.fixed_rpm;
  if (cfg.mode == POT_RPM) {
    const uint32_t value = uint32_t(adc) << TMP_RPM_SHIFT;
    return value > TMP_RPM_CAP ? TMP_RPM_CAP : value;
  }
  const uint32_t steps = (now - last) / cfg.sweep_interval;
  last += steps * cfg.sweep_interval;
  const uint32_t span = cfg.sweep_high_rpm - cfg.sweep_low_rpm;
  position = (position + steps) % (2 * span);
  return cfg.sweep_low_rpm + (position <= span ? position : 2 * span - position);
}

const char *Script::begin(int id, int rpm)
{
  count = 0;
  startRpm = 0;
  if (id < 0 || id >= MAX_WHEELS) return "wheel";
  if (rpm < 10 || rpm > maxRpm) return "rpm";
  wheel = id;
  startRpm = rpm;
  return nullptr;
}

const char *Script::append(int periods, int rpm, int phase1, int phase2, Fault fault, int arg)
{
  if (!startRpm) return "begin-first";
  if (count >= capacity) return "script-full";
  if (periods < 1 || periods > 65535) return "periods";
  if (rpm < 10 || rpm > maxRpm) return "rpm";
  const wheels &w = Wheels[wheel];
  const int n = w.wheel_max_edges;
  if (phase1 <= -n || phase1 >= n || phase2 <= -n || phase2 >= n) return "phase";
  int end = arg;
  if (fault == Fault::Drop) {
    if (arg < 1 || arg > 7) return "drop-mask";
  } else if (fault != Fault::None) {
    if (arg < 0 || arg >= n) return "slot";
    const uint8_t *states = w.edge_states_ptr;
    const bool before = states[(arg + n - 1) % n] & 1;
    const bool high = states[arg] & 1;
    if (fault == Fault::Missing) {
      if (before || !high) return "not-crank-rise";
      while (end < n && (states[end] & 1)) ++end;
      if (end == n && (states[0] & 1)) return "pulse-wraps";
    } else {
      if (fault == Fault::Extra && (before || high || (states[(arg + 1) % n] & 1)))
        return "not-isolated-gap";
      end = arg + 1;
    }
  }
  segments[count++] = {uint32_t(periods) * n, uint16_t(rpm),
                       uint16_t((phase1 + n) % n), uint16_t((phase2 + n) % n),
                       fault, uint16_t(arg), uint16_t(end)};
  return nullptr;
}

void Generator::select(uint8_t id)
{
  const wheels &w = Wheels[id];
  length = w.wheel_max_edges;
  degrees = w.wheel_degrees;
  // Keep the ISR data in RAM. Derive speed from the actual table span, not the AVR prescaler.
  memcpy(pattern, w.edge_states_ptr, length);
  periodTicks = clockHz * (degrees / 6);
  slot = emittedRpm = 0;
  remainder = 0;
}

void Generator::live(const configTable &cfg)
{
  select(cfg.wheel);
  script = nullptr;
  baseRpm = cfg.fixed_rpm;
  compressionLimit = cfg.useCompression ? cfg.compressionRPM : 0;
  dynamic = cfg.compressionDynamic;
  if (!compressionLimit) return;
  for (unsigned i = 0; i < 360; ++i) {
    const unsigned angle = (i + cfg.compressionOffset) % 360;
    switch (cfg.compressionType) {
      case COMPRESSION_TYPE_2CYL_4STROKE: compression[i] = sin_100_180[angle / 2]; break;
      case COMPRESSION_TYPE_6CYL_4STROKE: compression[i] = sin_100_120[angle % 120]; break;
      case COMPRESSION_TYPE_8CYL_4STROKE: compression[i] = sin_100_90[angle % 90]; break;
      default: compression[i] = sin_100_180[angle % 180]; break;
    }
  }
}

void Generator::run(const Script &program)
{
  select(program.wheel);
  script = &program;
  segment = 0;
  elapsed = 0;
  baseRpm = program.startRpm;
  compressionLimit = 0;
}

#ifdef ARDUINO_ARCH_ESP32
IRAM_ATTR
#endif
Frame Generator::next()
{
  if (!baseRpm || (script && segment == script->count)) {
    emittedRpm = 0;
    return {0, 0};
  }
  uint16_t speed = baseRpm;
  uint8_t levels = pattern[slot];
  if (script) {
    const Segment &step = script->segments[segment];
    if (!elapsed) {
      delta = int32_t(step.endRpm) - baseRpm;
      rampError = 0;
    }
    unsigned a = slot + step.cam1;
    unsigned b = slot + step.cam2;
    if (a >= length) a -= length;
    if (b >= length) b -= length;
    levels = (levels & 1) | (pattern[a] & 2) | (pattern[b] & 4);
    if (step.fault == Fault::Drop) {
      levels = (levels & ~step.arg) | markerBit;
    } else if (slot >= step.arg && slot < step.end) {
      levels |= markerBit;
      if (step.fault == Fault::Missing) levels &= ~1U;
      if (step.fault == Fault::Extra) levels |= 1;
    }
    // Linear in slot number. Reach the exact end RPM on the final slot.
    if (++elapsed == step.slots) {
      elapsed = 0;
      ++segment;
    } else if (delta) {
      rampError += delta > 0 ? delta : -delta;
      const uint32_t increment = rampError / (step.slots - 1);
      rampError %= step.slots - 1;
      if (delta > 0) baseRpm += increment;
      else baseRpm -= increment;
    }
  } else if (speed <= compressionLimit) {
    const unsigned angle = (uint32_t(slot) * degrees / length) % 360;
    uint32_t loss = compression[angle];
    if (dynamic) loss = loss * speed / compressionLimit;
    if (loss < speed) speed -= loss;
  }
  if (!slot) levels |= syncBit;
  if (++slot == length) slot = 0;

  // Remainder is a fraction of (rpm * length). Rescale without 64-bit ISR division.
  if (emittedRpm && speed != emittedRpm) {
    remainder = (remainder / emittedRpm) * speed +
                ((remainder % emittedRpm) * speed + emittedRpm / 2) / emittedRpm;
  }
  emittedRpm = speed;
  const uint32_t rate = uint32_t(speed) * length;
  const uint32_t ticks = periodTicks + remainder;
  remainder = ticks % rate;
  return {ticks / rate, levels};
}

} // namespace bench
#endif
