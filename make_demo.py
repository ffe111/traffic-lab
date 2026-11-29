"""Generate a fixed-camera fixture with four valid crossings and one outside the line."""

import argparse
from pathlib import Path

import cv2
import numpy as np

from traffic_pipeline import open_writer


def generate(path):
    fps, width, height = 20, 640, 360
    # Spawn frame, lane center, x start/end, size, color; each trip spans 60 frames.
    trips = [
        (8, 112, 35, 605, 52, (165, 190, 240)),
        (22, 176, 600, 40, 38, (190, 225, 170)),
        (32, 328, 30, 610, 54, (250, 200, 175)),  # passes outside finite line
        (64, 112, 35, 605, 68, (120, 215, 240)),
        (79, 237, 600, 40, 32, (215, 200, 240)),
    ]
    bg = np.full((height, width, 3), (62, 73, 58), dtype=np.uint8)
    cv2.rectangle(bg, (0, 66), (639, 273), (47, 48, 50), -1)
    cv2.rectangle(bg, (0, 308), (639, 349), (47, 48, 50), -1)
    for y in (143, 208):
        for x in range(0, width, 48):
            cv2.line(bg, (x, y), (x + 22, y), (118, 118, 118), 2)
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        raise FileExistsError(path)
    writer = open_writer(path, fps, (width, height))
    try:
        for i in range(160):
            frame = bg.copy()
            for start, y, a, b, size, color in trips:
                if 0 <= i - start <= 60:
                    x = round(a + (b - a) * (i - start) / 60)
                    cv2.rectangle(frame, (x - size // 2, y - 11), (x + size // 2, y + 11), color, -1)
            writer.write(frame)
    finally:
        writer.release()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('out', type=Path)
    args = parser.parse_args()
    generate(args.out)
    print(f'{args.out}: expected 2 left to right, 2 right to left; 1 outside the line')
