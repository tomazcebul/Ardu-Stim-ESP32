// SPDX-License-Identifier: GPL-3.0-or-later
#ifndef __AVR__
#include "console.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

namespace bench {

Console::Console(Board &device) : board(device)
{
  settings.version = VERSION;
  settings.wheel = THIRTY_SIX_MINUS_ONE_WITH_SECOND_TRIGGER;
  settings.mode = FIXED_RPM;
  settings.fixed_rpm = 0;
  settings.compressionType = COMPRESSION_TYPE_4CYL_4STROKE;
}

void Console::restore(const uint8_t *packet, size_t length)
{
  if (length != sizeof(settings) || !decodeConfig(packet, settings)) error("stored-config");
}

void Console::print(const char *text)
{
  board.write(reinterpret_cast<const uint8_t *>(text), strlen(text));
}

void Console::number(unsigned value, const char *separator)
{
  char buf[16];
  snprintf(buf, sizeof(buf), "%u%s", value, separator);
  print(buf);
}

void Console::error(const char *reason)
{
  board.stop();
  script.count = 0;
  script.startRpm = 0;
  print("ERR ");
  print(reason);
  print("\r\n");
}

void Console::expire(uint32_t nowMs)
{
  if ((used || discard) && nowMs - lastByte >= 1000) {
    used = 0;
    discard = false;
    error("timeout");
  }
}

void Console::receive(uint8_t byte, uint32_t nowMs)
{
  expire(nowMs);
  lastByte = nowMs;
  const bool newline = byte == '\r' || byte == '\n';
  if (discard) {
    if (newline) discard = false;
    return;
  }
  if (!used && newline) return;
  // Never interpret command characters or newlines inside a GUI payload.
  if (used && input[0] == '!') {
    if (newline) {
      input[used] = 0;
      used = 0;
      const char *failure = command(reinterpret_cast<char *>(input + 1));
      if (failure) error(failure);
    } else if (byte < 32 || byte > 126 || used >= sizeof(input) - 1) {
      used = 0;
      discard = true;
      error("line");
    } else {
      input[used++] = byte;
    }
    return;
  }
  input[used++] = byte;
  if (input[0] == '!') return;
  const size_t size = input[0] == 'c' ? sizeof(settings) :
                      input[0] == 'S' ? 2 : input[0] == 'r' ? 7 : 1;
  if (used == size) {
    used = 0;
    legacy();
  }
}

void Console::legacy()
{
  const wheels &wheel = Wheels[settings.wheel];
  switch (input[0]) {
    case 'a': return;
    case 'C':
      board.write(reinterpret_cast<const uint8_t *>(&settings), sizeof(settings));
      return;
    case 'L':
      for (const wheels &item : Wheels) {
        print(item.decoder_name);
        print("\r\n");
      }
      return;
    case 'n': number(MAX_WHEELS); return;
    case 'N': number(settings.wheel); return;
    case 'p': number(wheel.wheel_max_edges); return;
    case 'P':
      for (unsigned i = 0; i < wheel.wheel_max_edges; ++i)
        number(wheel.edge_states_ptr[i], i + 1 == wheel.wheel_max_edges ? "\r\n" : ",");
      number(wheel.wheel_degrees);
      return;
    case 'R': {
      const Status status = board.status();
      if (status.mode == Mode::TimingError) return error("timing");
      number(status.rpm);
      return;
    }
  }
  if (script.startRpm) return error("stop-script-first");
  bool start = board.status().mode == Mode::Live;
  switch (input[0]) {
    case 'c':
      input[0] = VERSION;
      if (!decodeConfig(input, settings)) return error("config");
      start = true;
      break;
    case 'r': {
      uint8_t packet[sizeof(settings)];
      memcpy(packet, &settings, sizeof(packet));
      packet[2] = LINEAR_SWEPT_RPM;
      memcpy(packet + 5, input + 1, 6);
      if (!decodeConfig(packet, settings)) return error("sweep");
      start = true;
      break;
    }
    case 'S':
      if (input[1] >= MAX_WHEELS) return error("wheel");
      settings.wheel = input[1];
      break;
    case 'X':
      settings.wheel = (settings.wheel + 1) % MAX_WHEELS;
      print(Wheels[settings.wheel].decoder_name);
      print("\r\n");
      break;
    case 's':
      if (!board.save(settings)) error("save");
      return;
    default: return error("command");
  }
  if (start && !board.live(settings)) error("timer");
}

static bool integer(const char *word, int &value)
{
  if (!word) return false;
  char *end;
  const long n = strtol(word, &end, 10);
  if (end == word || *end || n < -65535 || n > 65535) return false;
  value = int(n);
  return true;
}

const char *Console::command(char *line)
{
  char *rest;
  const char *op = strtok_r(line, " ", &rest);
  if (!op) return "command";
  const char *args[6];
  unsigned count = 0;
  for (char *token = strtok_r(nullptr, " ", &rest); token; token = strtok_r(nullptr, " ", &rest)) {
    if (count == 6) return "arguments";
    args[count++] = token;
  }
  const Status status = board.status();
  if (!strcmp(op, "STATUS") && !count) {
    if (status.mode == Mode::TimingError) return "timing";
    print("OK ESP32-STIM ");
    if (status.mode == Mode::Running) print("RUNNING ");
    else if (status.mode == Mode::Done) print("DONE ");
    else if (status.mode == Mode::Live) print("LIVE ");
    else print(script.startRpm ? "READY " : "IDLE ");
    number(status.rpm);
    return nullptr;
  }
  if (!strcmp(op, "STOP") && !count) {
    board.stop();
    script.startRpm = 0;
    script.count = 0;
  } else if (!strcmp(op, "BEGIN") && count == 2) {
    int wheel, rpm;
    if (!integer(args[0], wheel) || !integer(args[1], rpm)) return "arguments";
    board.stop();
    if (const char *failure = script.begin(wheel, rpm)) return failure;
  } else if (!strcmp(op, "STEP") && (count == 4 || count == 6)) {
    if (status.mode != Mode::Idle) return "begin-first";
    int periods, rpm, a, b, arg = 0;
    if (!integer(args[0], periods) || !integer(args[1], rpm) ||
        !integer(args[2], a) || !integer(args[3], b)) return "arguments";
    Fault fault = Fault::None;
    if (count == 6) {
      if (!integer(args[5], arg)) return "arguments";
      if (!strcmp(args[4], "DROP")) fault = Fault::Drop;
      else if (!strcmp(args[4], "MISS")) fault = Fault::Missing;
      else if (!strcmp(args[4], "EXTRA")) fault = Fault::Extra;
      else if (!strcmp(args[4], "MARK")) fault = Fault::Mark;
      else return "fault";
    }
    if (const char *failure = script.append(periods, rpm, a, b, fault, arg)) return failure;
  } else if (!strcmp(op, "RUN") && !count) {
    if (!script.count) return "empty-script";
    if (status.mode == Mode::Running) return "already-running";
    if (status.mode == Mode::TimingError || !board.run(script)) return "timer";
  } else if (!strcmp(op, "LIVE") && !count) {
    if (script.startRpm) return "stop-script-first";
    if (!board.live(settings)) return "timer";
  } else {
    return "command";
  }
  print("OK\r\n");
  return nullptr;
}

} // namespace bench
#endif
