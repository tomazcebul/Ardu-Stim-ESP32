// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once

#include "bench.h"
#include <stddef.h>

namespace bench {

enum class Mode { Idle, Live, Running, Done, TimingError };

struct Status {
  Mode mode;
  uint16_t rpm;
};

struct Board {
  virtual Status status() = 0;
  virtual void stop() = 0;
  virtual bool live(const configTable &config) = 0;
  virtual bool run(const Script &script) = 0;
  virtual bool save(const configTable &config) = 0;
  virtual void write(const uint8_t *data, size_t length) = 0;
};

class Console {
public:
  explicit Console(Board &device);
  void restore(const uint8_t *packet, size_t length);
  void receive(uint8_t byte, uint32_t nowMs);
  void expire(uint32_t nowMs);

private:
  Board &board;
  configTable settings{};
  Script script{};
  uint8_t input[96];
  size_t used = 0;
  uint32_t lastByte = 0;
  bool discard = false;

  void legacy();
  const char *command(char *line);
  void error(const char *reason);
  void print(const char *text);
  void number(unsigned value, const char *separator = "\r\n");
};

} // namespace bench
