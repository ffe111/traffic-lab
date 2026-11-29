"""Write a blurred COPY of a Traffic Lab photo or clip. The original is never modified.

Manual regions are the dependable path. --auto-faces uses OpenCV's bundled Haar face
cascade, which misses faces (small, profile, occluded) so it is an aid, not a guarantee.
Thai licence plates have no bundled detector: cover them with --region.
"""
import argparse
from pathlib import Path

import cv2
import numpy as np

IMAGE_SUFFIXES = {'.png', '.jpg', '.jpeg'}
CASCADES = ('haarcascade_frontalface_default.xml', 'haarcascade_profileface.xml')


def parse_region(value):
    """'x,y,w,h' as fractions of the frame, e.g. 0.4,0.6,0.2,0.1."""
    try:
        x, y, w, h = (float(part) for part in value.split(','))
    except ValueError:
        raise argparse.ArgumentTypeError('region must be x,y,w,h')
    if not (0 <= x < 1 and 0 <= y < 1 and 0 < w <= 1 and 0 < h <= 1 and x + w <= 1.0001 and y + h <= 1.0001):
        raise argparse.ArgumentTypeError('region fractions must stay inside the frame')
    return x, y, w, h


def blur_box(frame, x0, y0, x1, y1):
    height, width = frame.shape[:2]
    x0, y0, x1, y1 = max(0, x0), max(0, y0), min(width, x1), min(height, y1)
    if x1 - x0 < 2 or y1 - y0 < 2:
        return
    roi = frame[y0:y1, x0:x1]
    # Heavy pixelation then blur: not reversible by deblurring.
    small = cv2.resize(roi, (max(1, (x1 - x0) // 12), max(1, (y1 - y0) // 12)), interpolation=cv2.INTER_AREA)
    roi[:] = cv2.GaussianBlur(cv2.resize(small, (x1 - x0, y1 - y0), interpolation=cv2.INTER_NEAREST), (0, 0), 6)


class Redactor:
    def __init__(self, regions=(), auto_faces=False):
        self.regions = list(regions)
        self.cascades = [cv2.CascadeClassifier(cv2.data.haarcascades + name) for name in CASCADES] if auto_faces else []
        if auto_faces and any(c.empty() for c in self.cascades):
            raise RuntimeError('OpenCV face cascade not found')
        self.faces = 0

    def apply(self, frame):
        height, width = frame.shape[:2]
        for x, y, w, h in self.regions:
            blur_box(frame, int(x * width), int(y * height), int((x + w) * width + 0.5), int((y + h) * height + 0.5))
        if self.cascades:
            gray = cv2.equalizeHist(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY))
            for cascade in self.cascades:
                for fx, fy, fw, fh in cascade.detectMultiScale(gray, 1.1, 4, minSize=(20, 20)):
                    pad = fw // 4
                    blur_box(frame, fx - pad, fy - pad, fx + fw + pad, fy + fh + pad)
                    self.faces += 1
        return frame


def redact_file(source, target, redactor):
    source, target = Path(source), Path(target)
    if source.resolve() == target.resolve():
        raise ValueError('Output must be a different file from the original')
    if target.exists():
        raise ValueError(f'Refusing to overwrite {target}')
    if source.suffix.lower() in IMAGE_SUFFIXES:
        frame = cv2.imread(str(source))
        if frame is None:
            raise ValueError(f'Cannot read image: {source}')
        if not cv2.imwrite(str(target), redactor.apply(frame)):
            raise ValueError(f'Cannot write image: {target}')
        return 1
    capture = cv2.VideoCapture(str(source))
    if not capture.isOpened():
        raise ValueError(f'Cannot read video: {source}')
    fps = capture.get(cv2.CAP_PROP_FPS)
    fps = fps if fps and 1 <= fps <= 120 else 30.0
    writer, frames = None, 0
    try:
        while True:
            ok, frame = capture.read()
            if not ok:
                break
            if writer is None:
                height, width = frame.shape[:2]
                writer = cv2.VideoWriter(str(target), cv2.VideoWriter_fourcc(*'mp4v'), fps, (width, height))
                if not writer.isOpened():
                    raise ValueError(f'Cannot write MP4: {target}')
            writer.write(redactor.apply(frame))
            frames += 1
    finally:
        capture.release()
        if writer is not None:
            writer.release()
    if not frames:
        target.unlink(missing_ok=True)
        raise ValueError(f'No frames decoded from {source}')
    return frames


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('source', help='PNG/JPG photo or video (WebM/MP4)')
    parser.add_argument('output', help='new file; photos keep their format, clips are written as MP4 (use .mp4)')
    parser.add_argument('--region', action='append', type=parse_region, default=[], metavar='X,Y,W,H',
                        help='fractional box to always blur; repeatable')
    parser.add_argument('--auto-faces', action='store_true', help='also blur faces found by the Haar cascade (best effort)')
    args = parser.parse_args()
    if not args.region and not args.auto_faces:
        parser.error('give at least one --region or --auto-faces')
    redactor = Redactor(args.region, args.auto_faces)
    frames = redact_file(args.source, args.output, redactor)
    print(f'Wrote {args.output}: {frames} frame(s), {len(args.region)} fixed region(s), {redactor.faces} auto face box(es)')


if __name__ == '__main__':
    main()
