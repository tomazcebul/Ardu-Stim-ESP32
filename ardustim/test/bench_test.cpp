// SPDX-License-Identifier: GPL-3.0-or-later
#include "console.h"
#include <algorithm>
#include <cassert>
#include <cstdio>
#include <fstream>
#include <string>
#include <vector>

#ifdef NDEBUG
#error "Run the host tests with assertions enabled"
#endif

using namespace bench;

static void wheelTiming()
{
  Generator gen;
  for (unsigned id = 0; id < MAX_WHEELS; ++id) {
    const wheels &wheel = Wheels[id];
    const unsigned n = wheel.wheel_max_edges;
    assert(n > 1 && n <= maxSlots);
    assert(wheel.wheel_degrees == 360 || wheel.wheel_degrees == 720);
    for (int rpm : {1000, 3000, 6500, 10000}) {
      Script plan;
      assert(!plan.begin(id, rpm));
      assert(!plan.append(2, rpm, 0, 0, Fault::None, 0));
      gen.run(plan);
      uint64_t elapsed = 0;
      for (unsigned i = 0; i < 2 * n; ++i) {
        const Frame f = gen.next();
        assert(f.ticks > 0);
        assert(f.levels == (wheel.edge_states_ptr[i % n] | (i % n ? 0 : syncBit)));
        elapsed += f.ticks;
        const uint64_t expected = uint64_t(i + 1) * clockHz * wheel.wheel_degrees / (6 * rpm * n);
        assert(elapsed == expected);
      }
      const Frame end = gen.next();
      assert(!end.ticks && !end.levels && gen.rpm() == 0);
    }
  }
}

static void liveModes()
{
  configTable c{};
  SpeedControl speed;
  c.mode = LINEAR_SWEPT_RPM;
  c.sweep_low_rpm = 100;
  c.sweep_high_rpm = 103;
  c.sweep_interval = 200;
  const uint32_t start = UINT32_MAX - 400;
  speed.reset(start);
  assert(speed.rpm(c, start + 199, 0) == 100);
  assert(speed.rpm(c, start + 600, 0) == 103);
  assert(speed.rpm(c, start + 1000, 0) == 101);
  assert(speed.rpm(c, start + 2400, 0) == 100);
  c.mode = POT_RPM;
  assert(speed.rpm(c, 0, 0) == 0);
  assert(speed.rpm(c, 0, 250) == 4000);
  assert(speed.rpm(c, 0, 1023) == 9000);

  c.mode = FIXED_RPM;
  c.fixed_rpm = 200;
  assert(speed.rpm(c, 0, 0) == 200);
  c.wheel = DIZZY_FOUR_CYLINDER;
  c.useCompression = true;
  c.compressionType = COMPRESSION_TYPE_4CYL_4STROKE;
  c.compressionRPM = 400;
  Generator gen;
  gen.live(c);
  gen.next();
  assert(gen.rpm() == 200);
  gen.next();
  assert(gen.rpm() == 100);
  c.compressionDynamic = true;
  c.compressionOffset = 90;
  gen.live(c);
  gen.next();
  assert(gen.rpm() == 150);
  gen.setSpeed(401);
  gen.next();
  assert(gen.rpm() == 401);
  gen.setSpeed(0);
  assert(gen.next().ticks == 0);
}

struct HostBoard : Board {
  Generator gen;
  Mode mode = Mode::Idle;
  std::string reply;
  std::string saved;
  Status status() override {
    return {mode, uint16_t(mode == Mode::Idle ? 0 : gen.rpm())};
  }
  void stop() override { mode = Mode::Idle; }
  bool live(const configTable &cfg) override {
    gen.live(cfg);
    mode = Mode::Live;
    return true;
  }
  bool run(const Script &script) override {
    gen.run(script);
    mode = Mode::Running;
    return true;
  }
  bool save(const configTable &cfg) override {
    saved.assign(reinterpret_cast<const char *>(&cfg), sizeof(cfg));
    return true;
  }
  void write(const uint8_t *p, size_t n) override {
    reply.append(reinterpret_cast<const char *>(p), n);
  }

  Console console{*this};
  std::string send(const std::string &bytes) {
    reply.clear();
    for (uint8_t c : bytes) console.receive(c, 0);
    return reply;
  }
  std::vector<Frame> capture(unsigned count) {
    assert(mode == Mode::Running);
    std::vector<Frame> frames;
    for (unsigned i = 0; i < count; ++i) {
      frames.push_back(gen.next());
      assert(frames.back().ticks);
    }
    assert(!gen.next().ticks);
    mode = Mode::Done;
    return frames;
  }
};

static void desktopProtocol()
{
  HostBoard b{};
  const std::string names = b.send("nL");
  assert(names.find(std::to_string(MAX_WHEELS) + "\r\n4 cylinder dizzy\r\n") == 0);
  assert(std::count(names.begin(), names.end(), '\n') == MAX_WHEELS + 1);
  assert(b.send("S\x04sNp") == "4\r\n240\r\n");
  assert(b.mode == Mode::Idle);
  const std::string pattern = b.send("P");
  assert(std::count(pattern.begin(), pattern.end(), ',') == 239);
  assert(pattern.substr(pattern.size() - 7) == "\r\n720\r\n");

  // The binary payload includes newline and '!' bytes; neither starts a command.
  const uint8_t wire[] = {'c', 28, 1, 0x21, 0x0a, 100, 0, 0x70, 0x17, 0xe8, 3,
                          1, 3, 0x90, 1, 0x2c, 1, 1};
  std::string packet(reinterpret_cast<const char *>(wire), sizeof(wire));
  assert(b.send(packet.substr(0, 7)).empty() && b.mode == Mode::Idle);
  assert(b.send(packet.substr(7)).empty() && b.mode == Mode::Live);
  b.gen.next();
  assert(b.send("R") == "2593\r\n");
  packet[0] = 2;
  assert(b.send("Cs") == packet && b.saved == packet);
  HostBoard reboot{};
  reboot.console.restore(wire + 1, sizeof(wire) - 1);
  assert(reboot.reply == "ERR stored-config\r\n");
  reboot.console.restore(reinterpret_cast<const uint8_t *>(packet.data()), packet.size());
  assert(reboot.send("C") == packet && reboot.mode == Mode::Idle);
  std::string bad = packet;
  bad[0] = 'c';
  bad[1] = MAX_WHEELS;
  assert(b.send(bad) == "ERR config\r\n" && b.mode == Mode::Idle);
  assert(b.send("C") == packet);
  assert(b.send("c123").empty());
  b.console.expire(1000);
  assert(b.reply == "ERR timeout\r\n");
}

static unsigned rises(const std::vector<Frame> &frames, unsigned start, unsigned count, int mask)
{
  unsigned result = 0;
  for (unsigned i = start; i < start + count; ++i)
    if ((frames[i].levels & mask) && (i == 0 || !(frames[i - 1].levels & mask))) ++result;
  return result;
}

static void faultsAndReplay()
{
  HostBoard b{};
  assert(b.send("!BEGIN 28 3000\r\n") == "OK\r\n");
  for (const char *op : {"", " MISS 4", " EXTRA 70", " DROP 2", " DROP 1", " MARK 5"})
    assert(b.send(std::string("!STEP 1 3000 0 0") + op + "\n") == "OK\r\n");
  assert(b.send("!RUN\n") == "OK\r\n");
  auto f = b.capture(6 * 144);
  assert(b.send("!STATUS\n") == "OK ESP32-STIM DONE 0\r\n");
  const unsigned teeth[] = {70, 69, 71, 70, 0, 70};
  for (unsigned i = 0; i < 6; ++i) {
    assert(rises(f, i * 144, 144, 1) == teeth[i]);
    assert(rises(f, i * 144, 144, 2) == (i == 3 ? 0U : 1U));
  }
  assert((f[144 + 4].levels & (markerBit | 1)) == markerBit);
  assert((f[288 + 70].levels & (markerBit | 1)) == (markerBit | 1));
  assert(f[720 + 5].levels == markerBit);
  assert(b.send("!RUN\n") == "OK\r\n");
  auto repeat = b.capture(f.size());
  for (size_t i = 0; i < f.size(); ++i)
    assert(repeat[i].ticks == f[i].ticks && repeat[i].levels == f[i].levels);
}

static void rampsAndPhase()
{
  HostBoard b{};
  assert(b.send("!BEGIN 4 1000\n!STEP 2 6500 0 0\n!STEP 1 1000 0 0\n!RUN\n") ==
         "OK\r\nOK\r\nOK\r\nOK\r\n");
  auto f = b.capture(720);
  assert(f[0].ticks == 5000 && f[479].ticks >= 769 && f[479].ticks <= 770 && f.back().ticks == 5000);
  double expected = 0;
  uint32_t measured = 0;
  for (unsigned i = 0; i < f.size(); ++i) {
    const int target = i < 480 ? 1000 + (5500 * i) / 479 : 6500 - (5500 * (i - 480)) / 239;
    expected += 5000000.0 / target;
    measured += f[i].ticks;
    assert(measured < expected + 1 && measured > expected - 1.01);
  }
  assert(rises(f, 0, 720, 1) == 348 && rises(f, 0, 720, 2) == 3);
  for (unsigned i = 1; i < 480; ++i) assert(f[i].ticks <= f[i - 1].ticks);
  for (unsigned i = 480; i < 720; ++i) assert(f[i].ticks >= f[i - 1].ticks);

  assert(b.send("!BEGIN " + std::to_string(BMW_N20) + " 2000\n!STEP 1 2000 2 -3\n!RUN\n")
         == "OK\r\nOK\r\nOK\r\n");
  f = b.capture(240);
  assert(!(f[27].levels & 2) && (f[28].levels & 2));
  assert(!(f[32].levels & 4) && (f[33].levels & 4));
  assert(rises(f, 0, 240, 1) == 116);
}

static void upstreamPatterns()
{
  HostBoard b{};
  for (const auto &wheel : {JEEP2000_4CYL, JEEP2000_6CYL, GM_40_OSS}) {
    assert(b.send("!BEGIN " + std::to_string(wheel) + " 3000\n!STEP 1 3000 0 0\n!RUN\n")
           == "OK\r\nOK\r\nOK\r\n");
    const bool shaft = wheel == GM_40_OSS;
    const unsigned slots = shaft ? 80 : 360;
    const auto f = b.capture(slots);
    const unsigned teeth = shaft ? 40 : (wheel == JEEP2000_4CYL ? 16 : 24);
    assert(rises(f, 0, slots, 1) == teeth);
    assert(rises(f, 0, slots, 2) == (shaft ? 0U : 1U));
    uint32_t ticks = 0;
    for (const Frame &frame : f) ticks += frame.ticks;
    assert(ticks == (shaft ? clockHz / 50 : clockHz / 25));
  }
}

static void invalidPrograms()
{
  HostBoard b{};
  for (const char *invalid : {"0 1000 0 0", "1 0 0 0", "1 1000 -144 0",
                              "1 1000 0 0 MISS 1", "1 1000 0 0 EXTRA 1",
                              "1 1000 0 0 DROP 8", "1 1000 0 0 MARK 144",
                              "65536 1000 0 0", "1 1000x 0 0"}) {
    b.send("!BEGIN 28 1000\n!STEP 1 2000 0 0\n");
    assert(b.send(std::string("!STEP ") + invalid + "\n").find("ERR ") == 0);
    assert(b.send("!RUN\n") == "ERR empty-script\r\n");
  }
  b.send("!BEGIN 28 1500\n!STEP 1 1500 0 0\n!RUN\n");
  assert(b.send("!STOP\n") == "OK\r\n" && b.mode == Mode::Idle);
  assert(b.send("!RUN\n") == "ERR empty-script\r\n");
  assert(b.send("!" + std::string(110, 'X') + "\n") == "ERR line\r\n");
  assert(b.send("!STATUS\n") == "OK ESP32-STIM IDLE 0\r\n");
}

static void example(const char *path, unsigned slots, unsigned periods,
                    unsigned crank, unsigned cam, unsigned markers, bool trace)
{
  HostBoard b{};
  std::ifstream script(path);
  assert(script);
  std::string line;
  while (std::getline(script, line)) {
    line = line.substr(0, line.find('#'));
    if (line.find_first_not_of(" \r\t") == std::string::npos) continue;
    assert(b.send(line + "\n") == "OK\r\n");
  }
  assert(b.send("!RUN\n") == "OK\r\n");
  const auto f = b.capture(slots);
  assert(rises(f, 0, slots, syncBit) == periods);
  assert(rises(f, 0, slots, 1) == crank);
  assert(rises(f, 0, slots, 2) == cam);
  assert(rises(f, 0, slots, markerBit) == markers);
  if (trace) {
    for (const Frame &frame : f)
      printf("%s,%u,%u,%u\n", path, clockHz, frame.ticks, unsigned(frame.levels));
    return;
  }
  printf("%s: %u periods, %u crank rises, %u cam rises, %u marker rises\n",
         path, periods, crank, cam, markers);
}

int main(int argc, char **argv)
{
  const bool trace = argc == 2 && std::string(argv[1]) == "--trace";
  if (argc != 1 && !trace) {
    fprintf(stderr, "Usage: bench_test [--trace]\n");
    return 2;
  }
  wheelTiming();
  liveModes();
  desktopProtocol();
  faultsAndReplay();
  rampsAndPhase();
  upstreamPatterns();
  invalidPrograms();
  if (trace) puts("scenario,clock_hz,ticks,levels");
  example("examples/36-1.stim", 143 * 144, 143, 143 * 70, 141, 4, trace);
  example("examples/60-2.stim", 25 * 240, 25, 24 * 116, 25, 3, trace);
  if (trace) return 0;
  printf("PASS: %d wheels at four speeds, live modes, desktop frames, deterministic scripts and errors\n",
         MAX_WHEELS);
}
