# SPDX-License-Identifier: GPL-3.0-or-later
"""Render the two checked host traces. All digital levels and times come from bench_test."""

import argparse
import csv
import subprocess
from itertools import accumulate
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LANES = (("Crank", "#1864ab"), ("Cam 1", "#087f5b"), ("Cam 2", "#495057"),
         ("SYNC", "#7048a8"), ("MARK", "#be4900"))
# One-based period, reference period, first zero-based slot, caption.
WINDOWS = {
    "36-1": [
        (75, 79, 0, "MISS 4: one tooth removed"),
        (76, 79, 58, "EXTRA 70: one tooth inserted; Cam 1 advanced"),
        (77, 79, 58, "DROP 2: Cam 1 held low"),
        (143, 1, 0, "MARK 0: marker only, crank unchanged"),
    ],
    "60-2": [
        (11, 10, 0, "DROP 1: crank held low"),
        (16, 15, 8, "MISS 16: one tooth removed"),
        (17, 15, 110, "EXTRA 117: one tooth inside the gap"),
        (18, 22, 184, "Cam 1 retarded: slot 191 to 193"),
    ],
}
Frame = tuple[int, int]
Period = list[Frame]


def traces(executable: Path) -> tuple[int, dict[str, list[Period]]]:
    result = subprocess.run([str(executable.resolve()), "--trace"], cwd=ROOT,
                            capture_output=True, text=True, check=True)
    data: dict[str, list[Period]] = {}
    clock = 0
    for row in csv.DictReader(result.stdout.splitlines()):
        name = Path(row["scenario"]).stem
        hz, ticks, levels = (int(row[field]) for field in ("clock_hz", "ticks", "levels"))
        if hz <= 0 or clock not in (0, hz) or ticks <= 0 or not 0 <= levels < 32:
            raise ValueError(f"Bad frame: {row}")
        clock = hz
        periods = data.setdefault(name, [])
        if levels & 8:
            periods.append([])
        if not periods:
            raise ValueError(f"{name}: missing initial SYNC")
        periods[-1].append((ticks, levels))
    return clock, data


def render(name: str, clock: int, periods: list[Period]) -> str:
    svg = [
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1140 1130" width="1140" height="1130">',
        f'<title>{name} simulated trigger signals, not measured GPIO</title>',
        '<desc>Four windows of sixteen slots. Solid lines show the selected period; '
        'dashed grey shows a clean reference. Times are relative to each period start.</desc>',
        '<rect width="1140" height="1130" fill="white"/>',
        '<g font-family="Arial, Helvetica, sans-serif" fill="#000000">',
        f'<text x="30" y="40" font-size="28" font-weight="bold">{name} / crank and cam</text>',
        '<text x="1110" y="39" text-anchor="end" font-size="20">SIMULATED / not a capture</text>',
        '<text x="30" y="75" font-size="18">Solid: replay. Dashed: clean reference. '
        'Each division is one slot. Time in ms from the start of each period.</text>',
    ]
    for row, (number, reference, first, caption) in enumerate(WINDOWS[name]):
        top = 104 + 254 * row
        period = periods[number - 1]
        times = list(accumulate((ticks for ticks, _ in period), initial=0))
        span = times[first + 16] - times[first]
        svg.extend([
            f'<path d="M30 {top-10} H1110" stroke="#adb5bd"/>',
            f'<text x="30" y="{top+18}" font-size="21" font-weight="bold">P{number} / {caption}</text>',
            f'<text x="1110" y="{top+18}" text-anchor="end" font-size="17">Reference: P{reference}</text>',
        ])
        for offset in range(17):
            slot = first + offset
            x = 135 + 940 * (times[slot] - times[first]) / span
            color = "#c0cad4" if offset % 4 == 0 else "#ebeff3"
            svg.append(f'<path d="M{x:.2f} {top+33} v165" stroke="{color}"/>')
            if offset % 4 == 0:
                ms = times[slot] * 1000 / clock
                svg.append(f'<text x="{x:.2f}" y="{top+223}" text-anchor="middle" '
                           f'font-size="16">S{slot} / {ms:.3f}</text>')
        for lane, (label, color) in enumerate(LANES):
            low = top + 58 + lane * 33
            svg.append(f'<text x="30" y="{low-2}" font-size="18">{label}</text>')
            svg.append(f'<path d="M135 {low} h940" stroke="#dee2e6"/>')
            for p in (reference, number):
                frames = periods[p - 1]
                previous = frames[first - 1][1] if first else (periods[p - 2][-1][1] if p > 1 else 0)
                bit = 1 << lane
                path = f"M135 {low - (18 if previous & bit else 0)}"
                elapsed = 0
                for ticks, levels in frames[first:first + 16]:
                    if (previous ^ levels) & bit:
                        path += f" H{135 + 940 * elapsed / span:.2f} V{low - (18 if levels & bit else 0)}"
                    previous = levels
                    elapsed += ticks
                style = 'stroke="#83909e" stroke-dasharray="6 4"' if p == reference else f'stroke="{color}"'
                svg.append(f'<path d="{path} H{135 + 940 * elapsed / span:.2f}" '
                           f'fill="none" {style} stroke-width="3"/>')
    return "\n".join([*svg, "</g>", "</svg>", ""])


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("executable", type=Path, help="Path to the native bench_test executable")
    parser.add_argument("--check", action="store_true", help="Fail instead of updating stale diagrams")
    args = parser.parse_args()
    clock, data = traces(args.executable)
    if data.keys() != WINDOWS.keys():
        parser.error(f"Unexpected examples: {sorted(data)}")
    for name, periods in data.items():
        path = ROOT.parent / "docs" / f"{name}.svg"
        svg = render(name, clock, periods)
        if args.check:
            if not path.is_file() or path.read_text(encoding="ascii") != svg:
                parser.error(f"Regenerate {path.name} from bench_test")
        else:
            path.write_bytes(svg.encode("ascii"))
        ticks = sum(t for period in periods for t, _ in period)
        print(f"{name}: {len(periods)} periods, {ticks / clock:.7f} s")


if __name__ == "__main__":
    main()
