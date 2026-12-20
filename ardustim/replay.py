# SPDX-License-Identifier: GPL-3.0-or-later
"""Run a finite ESP32 Ardu-Stim scenario on an explicitly selected bench port."""

import argparse
import math
import time
from pathlib import Path

import serial


def load(path: Path) -> list[str]:
    commands = []
    for number, line in enumerate(path.read_text(encoding="ascii").splitlines(), 1):
        command = line.partition("#")[0].strip()
        if not command:
            continue
        expected = "!STEP " if commands else "!BEGIN "
        if not command.startswith(expected) or not command.isprintable() or len(command) > 95:
            raise ValueError(f"{path}:{number}: expected {expected.strip()} and arguments")
        commands.append(command)
    if not 2 <= len(commands) <= 33:
        raise ValueError("Expected one !BEGIN and 1 to 32 !STEP lines")
    return commands


def exchange(port: serial.Serial, command: str) -> str:
    packet = (command + "\n").encode("ascii")
    if port.write(packet) != len(packet):
        raise OSError(f"Incomplete write: {command}")
    reply = port.read_until(b"\n", size=128)
    if not reply.endswith(b"\r\n"):
        raise OSError(f"Missing or incomplete reply to {command}: {reply!r}")
    return reply[:-2].decode("ascii")


def replay(port: serial.Serial, commands: list[str], timeout: float) -> None:
    status = exchange(port, "!STATUS")
    if status not in ("OK ESP32-STIM IDLE 0", "OK ESP32-STIM DONE 0"):
        raise OSError(f"Expected an idle ESP32 Ardu-Stim: {status!r}")
    try:
        for command in [*commands, "!RUN"]:
            reply = exchange(port, command)
            if reply != "OK":
                raise OSError(f"{command}: {reply}")
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            status = exchange(port, "!STATUS")
            if status == "OK ESP32-STIM DONE 0":
                return
            if not status.startswith("OK ESP32-STIM RUNNING "):
                raise OSError(f"Unexpected run status: {status!r}")
            time.sleep(0.1)
        raise TimeoutError(f"Scenario exceeded {timeout:g} s")
    finally:
        if exchange(port, "!STOP") != "OK":
            raise OSError("Stop not acknowledged; verify outputs independently")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("scenario", type=Path)
    parser.add_argument("--port", required=True, help="Bench simulator USB-UART port")
    parser.add_argument("--timeout", type=float, default=60, help="Run timeout in seconds")
    args = parser.parse_args()
    if not math.isfinite(args.timeout) or args.timeout <= 0:
        parser.error("--timeout must be positive and finite")
    try:
        commands = load(args.scenario)
        with serial.Serial(args.port, 115200, timeout=2, write_timeout=2) as port:
            time.sleep(2)  # Opening the USB-UART bridge can reset a DevKit.
            port.reset_input_buffer()
            replay(port, commands, args.timeout)
    except (OSError, ValueError) as exc:
        parser.exit(1, f"{exc}\n")
    print(f"{args.scenario}: firmware reported completion; check the independent capture.")


if __name__ == "__main__":
    main()
