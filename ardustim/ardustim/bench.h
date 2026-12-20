// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once

#include "globals.h"
#include "enums.h"

namespace bench {

constexpr uint32_t clockHz = 10000000;
constexpr uint16_t maxSlots = 1080;
constexpr uint16_t maxRpm = 10000;
constexpr uint8_t syncBit = 8;
constexpr uint8_t markerBit = 16;

bool decodeConfig(const uint8_t *packet, configTable &result);

class SpeedControl {
public:
  void reset(uint32_t now);
  uint16_t rpm(const configTable &config, uint32_t now, uint16_t adc);

private:
  uint32_t last = 0;
  uint32_t position = 0;
};

enum class Fault : uint8_t { None, Drop, Missing, Extra, Mark };

struct Segment {
  uint32_t slots;
  uint16_t endRpm;
  uint16_t cam1, cam2;
  Fault fault;
  uint16_t arg, end;
};

struct Script {
  static constexpr uint8_t capacity = 32;
  uint8_t wheel = 0;
  uint16_t startRpm = 0;
  uint8_t count = 0;
  Segment segments[capacity];

  const char *begin(int id, int rpm);
  const char *append(int periods, int rpm, int phase1, int phase2, Fault fault, int arg);
};

struct Frame {
  uint32_t ticks;  // Hold the levels for this interval. Zero ends the run.
  uint8_t levels;
};

class Generator {
public:
  void live(const configTable &settings);
  void run(const Script &program);
  void setSpeed(uint16_t rpm) { baseRpm = rpm; }
  uint16_t rpm() const { return emittedRpm; }
  Frame next();

private:
  void select(uint8_t id);
  uint8_t pattern[maxSlots];
  uint16_t length, degrees;
  uint32_t periodTicks;
  uint16_t slot, baseRpm, emittedRpm;
  uint32_t remainder;
  uint8_t compression[360];
  uint16_t compressionLimit;
  bool dynamic;
  const Script *script;
  uint8_t segment;
  uint32_t elapsed, rampError;
  int32_t delta;
};

} // namespace bench
