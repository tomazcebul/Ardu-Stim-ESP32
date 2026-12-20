// SPDX-License-Identifier: GPL-3.0-or-later
#ifdef ARDUINO_ARCH_ESP32
#include <Arduino.h>
#include <Preferences.h>
#include <driver/gptimer.h>
#include <soc/gpio_reg.h>
#include "console.h"

namespace esp32stim {
using namespace bench;

// In bit order: crank, cam 1, cam 2, pattern sync, fault/event marker.
#if CONFIG_IDF_TARGET_ESP32S3
constexpr uint8_t outputs[] = {4, 6, 7, 8, 9};
constexpr uint8_t potPin = 1;
#elif CONFIG_IDF_TARGET_ESP32
constexpr uint8_t outputs[] = {18, 19, 21, 22, 23};
constexpr uint8_t potPin = 34;
#else
#error "Select the classic ESP32 or ESP32-S3 bench target"
#endif

portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
gptimer_handle_t timer;
uint32_t pinMask[32];
Generator generator;
Mode mode = Mode::Idle;
uint64_t deadline;
bool armed;
Preferences prefs;

void IRAM_ATTR drive(uint8_t levels)
{
  const uint32_t pins = pinMask[levels];
  REG_WRITE(GPIO_OUT_W1TC_REG, pinMask[31] & ~pins);
  REG_WRITE(GPIO_OUT_W1TS_REG, pins);
}

bool IRAM_ATTR schedule(uint64_t when)
{
  gptimer_alarm_config_t alarm{};
  alarm.alarm_count = when;
  uint64_t now;
  deadline = when;
  return gptimer_set_alarm_action(timer, &alarm) == ESP_OK &&
         gptimer_get_raw_count(timer, &now) == ESP_OK && now < when;
}

bool IRAM_ATTR onAlarm(gptimer_handle_t, const gptimer_alarm_event_data_t *event, void *)
{
  portENTER_CRITICAL_ISR(&mux);
  if (armed && event->alarm_value == deadline && event->count_value >= deadline) {
    const Frame frame = generator.next();
    if (!frame.ticks) {
      armed = false;
      mode = Mode::Done;
      drive(0);
    } else if (!schedule(deadline + frame.ticks)) {
      // Never burst through missed slots to catch up after an interrupt stall.
      armed = false;
      mode = Mode::TimingError;
      drive(0);
    } else {
      drive(frame.levels);
    }
  }
  portEXIT_CRITICAL_ISR(&mux);
  return false;
}

class EspBoard final : public Board {
public:
  Status status() override
  {
    portENTER_CRITICAL(&mux);
    const Status result{mode, uint16_t(armed ? generator.rpm() : 0)};
    portEXIT_CRITICAL(&mux);
    return result;
  }

  void stop() override
  {
    portENTER_CRITICAL(&mux);
    armed = false;
    mode = Mode::Idle;
    drive(0);
    portEXIT_CRITICAL(&mux);
    ESP_ERROR_CHECK(gptimer_set_alarm_action(timer, nullptr));
  }

  bool run(const Script &script) override
  {
    stop();
    generator.run(script);
    return start(Mode::Running);
  }

  bool live(const configTable &cfg) override
  {
    const bool restart = status().mode != Mode::Live || settings.wheel != cfg.wheel ||
      settings.useCompression != cfg.useCompression || settings.compressionRPM != cfg.compressionRPM ||
      settings.compressionType != cfg.compressionType || settings.compressionOffset != cfg.compressionOffset ||
      settings.compressionDynamic != cfg.compressionDynamic;
    if (restart) {
      stop();
      previous = 0;
      mode = Mode::Live;
    }
    settings = cfg;
    speed.reset(micros());
    return updateSpeed();
  }

  void service()
  {
    if (status().mode == Mode::Live && micros() - lastUpdate >= 1000 && !updateSpeed())
      Serial.println("ERR timer");
  }

  bool save(const configTable &cfg) override
  {
    // Do not schedule edges through an NVS flash erase.
    const bool resume = status().mode == Mode::Live;
    stop();
    if (prefs.putBytes("config", &cfg, sizeof(cfg)) != sizeof(cfg)) return false;
    return !resume || live(cfg);
  }

  void write(const uint8_t *data, size_t length) override
  {
    Serial.write(data, length);
  }

private:
  configTable settings{};
  SpeedControl speed;
  uint16_t previous = 0;
  uint32_t lastUpdate = 0;

  bool start(Mode next)
  {
    uint64_t now;
    portENTER_CRITICAL(&mux);
    armed = gptimer_get_raw_count(timer, &now) == ESP_OK && schedule(now + clockHz / 10000);
    mode = armed ? next : Mode::TimingError;
    const bool ok = armed;
    portEXIT_CRITICAL(&mux);
    return ok;
  }

  bool updateSpeed()
  {
    lastUpdate = micros();
    const uint16_t adc = settings.mode == POT_RPM ? analogRead(potPin) : 0;
    const uint16_t rpm = speed.rpm(settings, lastUpdate, adc);
    if (rpm == previous) return true;
    const bool starting = !previous;
    previous = rpm;
    if (!rpm) {
      stop();
      mode = Mode::Live;  // Still sample the pot while stopped.
    } else if (starting) {
      generator.live(settings);
      generator.setSpeed(rpm);
      return start(Mode::Live);
    } else {
      portENTER_CRITICAL(&mux);
      generator.setSpeed(rpm);
      portEXIT_CRITICAL(&mux);
    }
    return true;
  }
};

EspBoard board;
Console console(board);
} // namespace esp32stim

void setup()
{
  using namespace esp32stim;
  for (uint8_t pin : outputs) {
    pinMode(pin, OUTPUT);
    digitalWrite(pin, LOW);
  }
  for (unsigned value = 0; value < 32; ++value)
    for (unsigned bit = 0; bit < 5; ++bit)
      if (value & (1U << bit)) pinMask[value] |= 1U << outputs[bit];

  Serial.begin(115200);
  for (const wheels &wheel : Wheels) {
    ESP_ERROR_CHECK(wheel.wheel_max_edges >= 2 && wheel.wheel_max_edges <= maxSlots &&
                    (wheel.wheel_degrees == 360 || wheel.wheel_degrees == 720)
                    ? ESP_OK : ESP_ERR_INVALID_SIZE);
  }
  analogReadResolution(10);
  gptimer_config_t config{};
  config.clk_src = GPTIMER_CLK_SRC_DEFAULT;
  config.direction = GPTIMER_COUNT_UP;
  config.resolution_hz = bench::clockHz;
  ESP_ERROR_CHECK(gptimer_new_timer(&config, &timer));
  gptimer_event_callbacks_t callbacks{};
  callbacks.on_alarm = onAlarm;
  ESP_ERROR_CHECK(gptimer_register_event_callbacks(timer, &callbacks, nullptr));
  ESP_ERROR_CHECK(gptimer_enable(timer));
  ESP_ERROR_CHECK(gptimer_start(timer));

  if (!prefs.begin("ardustim", false)) {
    Serial.println("ERR nvs");
  } else if (prefs.isKey("config")) {
    uint8_t bytes[sizeof(configTable)];
    const size_t length = prefs.getBytes("config", bytes, sizeof(bytes));
    console.restore(bytes, length);
  }
}

void loop()
{
  using namespace esp32stim;
  console.expire(millis());
  while (Serial.available()) {
    const int value = Serial.read();
    if (value >= 0) console.receive(uint8_t(value), millis());
  }
  board.service();
  delay(1);
}
#endif
