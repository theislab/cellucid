"""Write the continuous colormaps' stops, ``assets/js/data/colormap-stops.js``.

Every colormap a menu names as matplotlib does is that colormap: its stops are
read from matplotlib's own table, never typed. A map is written as the fewest
evenly spaced stops whose straight lines stay within ``TOLERANCE`` of 255 of
every entry of the table, in every channel (a diverging map as an odd number,
so its middle is a stop), and ``data/palettes.js`` draws those lines.

Runs in the workspace's Python, when a colormap is added
(``tests/continuous-color-table-contract.test.mjs`` holds its output to
matplotlib's tables).
Run from the repository root::

    python scripts/generate-colormaps.py
"""

from __future__ import annotations

from pathlib import Path

import matplotlib
import numpy as np

TARGET = Path(__file__).resolve().parent.parent / "assets" / "js" / "data" / "colormap-stops.js"

# The largest difference from matplotlib's table, of 255.
TOLERANCE = 1

SEQUENTIAL = [
    "viridis", "plasma", "inferno", "magma", "cividis", "turbo", "twilight",
    "YlGnBu", "YlOrRd", "YlOrBr", "GnBu", "BuPu", "RdPu", "PuRd", "OrRd",
    "Blues", "Greens", "Reds", "Purples", "Oranges", "Greys",
    "hot", "cool", "jet", "rainbow", "ocean", "terrain",
    "spring", "summer", "autumn", "winter", "bone", "copper", "pink",
]
DIVERGING = ["coolwarm", "Spectral", "RdYlBu", "RdBu", "PiYG", "PRGn", "BrBG", "seismic"]


def table(name: str) -> np.ndarray:
    """matplotlib's 256 colors of a map, as bytes."""
    return np.rint(matplotlib.colormaps[name].resampled(256)(np.arange(256))[:, :3] * 255)


def stops(name: str, odd: bool) -> np.ndarray:
    """The fewest even stops within the tolerance; the whole table is always one."""
    colors = table(name)
    at = np.linspace(0.0, 1.0, 256)
    for count in range(3 if odd else 2, 256, 2 if odd else 1):
        even = np.linspace(0.0, 1.0, count)
        chosen = np.stack([np.rint(np.interp(even, at, colors[:, channel])) for channel in range(3)], axis=1)
        drawn = np.stack([np.interp(at, even, chosen[:, channel]) for channel in range(3)], axis=1)
        if np.abs(np.rint(drawn) - colors).max() <= TOLERANCE:
            return chosen
    return colors


def main() -> None:
    lines = [
        "// Written by scripts/generate-colormaps.py from matplotlib's colormap tables: never edited by hand.",
        "",
        "/**",
        " * The stops of each colormap `palettes.js` offers under matplotlib's name, evenly spaced from its lowest",
        " * value to its highest: six hexadecimal digits a color. The straight lines between them are matplotlib's",
        f" * table to within {TOLERANCE} of 255.",
        " *",
        " * @type {Readonly<Record<string, string>>}",
        " */",
        "export const COLORMAP_STOPS = Object.freeze({",
    ]
    for name in sorted([*SEQUENTIAL, *DIVERGING], key=str.lower):
        chosen = stops(name, name in DIVERGING).astype(np.uint8)
        lines.append(f"  {name.lower()}: '{''.join(f'{r:02x}{g:02x}{b:02x}' for r, g, b in chosen)}',")
    lines += ["});", ""]
    TARGET.write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    main()
