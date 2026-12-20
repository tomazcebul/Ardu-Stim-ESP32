# SPDX-License-Identifier: GPL-3.0-or-later
import unittest
from pathlib import Path
from unittest.mock import Mock

import serial

import replay


class ReplayTests(unittest.TestCase):
    def setUp(self):
        self.port = Mock(spec=serial.Serial)
        self.port.write.side_effect = len
        self.commands = replay.load(Path(__file__).resolve().parents[1] / "examples" / "36-1.stim")

    def test_complete_upload_before_start_and_stop_after_completion(self):
        self.port.read_until.side_effect = [
            b"OK ESP32-STIM IDLE 0\r\n",
            *([b"OK\r\n"] * len(self.commands)),
            b"OK\r\n",
            b"OK ESP32-STIM RUNNING 1000\r\n",
            b"OK ESP32-STIM DONE 0\r\n",
            b"OK\r\n",
        ]
        replay.replay(self.port, self.commands, 5)
        sent = [call.args[0].decode("ascii").rstrip() for call in self.port.write.call_args_list]
        self.assertEqual(sent, ["!STATUS", *self.commands, "!RUN", "!STATUS", "!STATUS", "!STOP"])

    def test_unrecognized_device_gets_no_script(self):
        self.port.read_until.return_value = b"other device\r\n"
        with self.assertRaisesRegex(OSError, "Expected an idle"):
            replay.replay(self.port, self.commands, 5)
        self.port.write.assert_called_once_with(b"!STATUS\n")

    def test_rejected_step_stops_without_starting(self):
        self.port.read_until.side_effect = [
            b"OK ESP32-STIM IDLE 0\r\n", b"OK\r\n", b"ERR phase\r\n", b"OK\r\n",
        ]
        with self.assertRaisesRegex(OSError, "ERR phase"):
            replay.replay(self.port, self.commands, 5)
        self.assertNotIn(b"!RUN\n", [call.args[0] for call in self.port.write.call_args_list])
        self.port.write.assert_called_with(b"!STOP\n")
