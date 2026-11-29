"""Offline traffic counting PoC. Video input is deliberately limited to local files."""

import argparse
from collections import Counter
import csv
from dataclasses import dataclass, field
import json
import math
from pathlib import Path
import time

import cv2
import numpy as np


@dataclass
class Detection:
    box: tuple[int, int, int, int]  # x1, y1, x2, y2
    kind: str

    @property
    def point(self):
        x1, y1, x2, y2 = self.box
        return ((x1 + x2) / 2, y2)  # approximates vehicle contact with the road


class MotionDetector:
    """Deterministic fixture detector: first frame must show the empty scene."""

    def __init__(self):
        self.background = None
        self.kernel = np.ones((3, 3), np.uint8)

    def __call__(self, frame):
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        if self.background is None:
            self.background = gray
        _, mask = cv2.threshold(cv2.absdiff(self.background, gray), 32, 255, cv2.THRESH_BINARY)
        mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, self.kernel)
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        out = []
        for contour in contours:
            if cv2.contourArea(contour) >= 150:
                x, y, w, h = cv2.boundingRect(contour)
                out.append(Detection((x, y, x + w, y + h), 'vehicle'))
        return out


class YoloXDetector:
    """OpenCV Zoo YOLOX 2022nov ONNX, COCO classes, CPU inference."""

    CLASSES = {1: 'bicycle', 2: 'car', 3: 'motorcycle', 5: 'bus', 7: 'truck'}

    def __init__(self, model, confidence):
        self.net = cv2.dnn.readNetFromONNX(str(model))
        self.confidence = confidence
        grids, strides = [], []
        for stride in (8, 16, 32):
            y, x = np.indices((640 // stride, 640 // stride))
            grids.append(np.column_stack((x.ravel(), y.ravel())))
            strides.append(np.full((x.size, 1), stride))
        self.grid = np.concatenate(grids).astype(np.float32)
        self.stride = np.concatenate(strides).astype(np.float32)

    def __call__(self, frame):
        height, width = frame.shape[:2]
        scale = min(640 / height, 640 / width)
        rw, rh = max(1, int(width * scale)), max(1, int(height * scale))
        padded = np.full((640, 640, 3), 114, dtype=np.uint8)
        padded[:rh, :rw] = cv2.resize(frame, (rw, rh))
        # OpenCV Zoo's demo uses RGB in the 0–255 range and pads bottom/right.
        self.net.setInput(cv2.dnn.blobFromImage(padded, swapRB=True))
        pred = self.net.forward().reshape(-1, 85)
        if len(pred) != len(self.grid):
            raise ValueError('Expected the OpenCV Zoo YOLOX model with 8400 anchors')
        labels = pred[:, 5:].argmax(axis=1)
        scores = pred[:, 4] * pred[np.arange(len(pred)), labels + 5]
        keep = (scores >= self.confidence) & np.isin(labels, list(self.CLASSES))
        if not np.any(keep):
            return []
        centers = (pred[keep, :2] + self.grid[keep]) * self.stride[keep]
        sizes = np.exp(pred[keep, 2:4]) * self.stride[keep]
        boxes = np.column_stack((centers - sizes / 2, sizes))
        labels, scores = labels[keep], scores[keep]
        indices = cv2.dnn.NMSBoxesBatched(boxes.tolist(), scores.tolist(), labels.tolist(), self.confidence, 0.5)
        detections = []
        for i in indices:
            x, y, w, h = boxes[i] / scale
            x1, y1 = max(0, round(x)), max(0, round(y))
            x2, y2 = min(width - 1, round(x + w)), min(height - 1, round(y + h))
            if x2 > x1 and y2 > y1:
                detections.append(Detection((x1, y1, x2, y2), self.CLASSES[int(labels[i])]))
        return detections


@dataclass
class Track:
    ident: int
    detection: Detection
    time: float
    velocity: tuple[float, float] = (0, 0)
    votes: Counter = field(default_factory=Counter)
    stable: tuple | None = None
    counted: bool = False

    @property
    def kind(self):
        return self.votes.most_common(1)[0][0]


class Tracker:
    """Small motion-predicted tracker; use a stronger tracker for crowded scenes."""

    def __init__(self, width, height, max_gap):
        self.diagonal = math.hypot(width, height)
        self.max_gap = max_gap
        self.active = {}
        self.next_id = 1

    def update(self, detections, timestamp):
        self.active = {i: t for i, t in self.active.items() if timestamp - t.time <= self.max_gap}
        candidates = []
        for i, track in self.active.items():
            x, y = track.detection.point
            dt = timestamp - track.time
            predicted = x + track.velocity[0] * dt, y + track.velocity[1] * dt
            gate = self.diagonal * min(0.13, 0.025 + 0.22 * dt)
            for j, detection in enumerate(detections):
                distance = math.dist(detection.point, predicted)
                if distance <= gate:
                    class_penalty = gate * 0.30 if track.kind != detection.kind else 0
                    candidates.append((distance + class_penalty, i, j))
        used, matched = set(), {}
        for _, i, j in sorted(candidates):
            if i in used or j in matched:
                continue
            track, detection = self.active[i], detections[j]
            dt = timestamp - track.time
            if dt > 0:
                measured = [(b - a) / dt for a, b in zip(track.detection.point, detection.point)]
                track.velocity = tuple(0.25 * old + 0.75 * new for old, new in zip(track.velocity, measured))
            track.detection, track.time = detection, timestamp
            track.votes[detection.kind] += 1
            matched[j] = track
            used.add(i)
        for j, detection in enumerate(detections):
            if j not in matched:
                ident = self.next_id
                self.next_id += 1
                track = Track(ident, detection, timestamp, votes=Counter({detection.kind: 1}))
                self.active[ident] = matched[j] = track
        return list(matched.values())


class LineCounter:
    def __init__(self, a, b, deadband):
        self.a, self.b = a, b
        self.dx, self.dy = b[0] - a[0], b[1] - a[1]
        self.length = math.hypot(self.dx, self.dy)
        self.deadband = deadband

    def observe(self, track):
        """Return (direction, interpolated seconds) once per track and finite line."""
        if track.counted:
            return None
        x, y = track.detection.point
        distance = (self.dx * (y - self.a[1]) - self.dy * (x - self.a[0])) / self.length
        if abs(distance) <= self.deadband:
            return None
        previous, track.stable = track.stable, (x, y, distance, track.time)
        if previous is None or previous[2] * distance > 0:
            return None
        px, py, old_distance, old_time = previous
        weight = old_distance / (old_distance - distance)
        cx, cy = px + weight * (x - px), py + weight * (y - py)
        projection = ((cx - self.a[0]) * self.dx + (cy - self.a[1]) * self.dy) / self.length**2
        if not 0 <= projection <= 1:
            return None
        track.counted = True
        direction = 'negative_to_positive' if distance > 0 else 'positive_to_negative'
        return direction, old_time + weight * (track.time - old_time)


def open_writer(path, fps, size):
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*'mp4v'), fps, size)
    if not writer.isOpened():
        writer.release()
        raise ValueError(f'Cannot write MP4: {path}')
    return writer


def draw(frame, tracks, counter, totals):
    annotated = frame.copy()
    color = (8, 230, 255)
    cv2.line(annotated, tuple(map(round, counter.a)), tuple(map(round, counter.b)), color, 2)
    for track in tracks:
        x1, y1, x2, y2 = track.detection.box
        cv2.rectangle(annotated, (x1, y1), (x2, y2), (100, 255, 90), 2)
        cv2.putText(annotated, f'{track.ident} {track.kind}', (x1, max(15, y1 - 4)),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.45, (100, 255, 90), 1, cv2.LINE_AA)
    label = f"- to +: {totals['negative_to_positive']}    + to -: {totals['positive_to_negative']}"
    cv2.rectangle(annotated, (0, 0), (300, 28), (25, 25, 25), -1)
    cv2.putText(annotated, label, (8, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.55, color, 1, cv2.LINE_AA)
    return annotated


def run(args):
    source = args.source.resolve(strict=True)
    if not source.is_file():
        raise ValueError('Source must be a local video file')
    detector = YoloXDetector(args.model.resolve(strict=True), args.confidence) if args.model else MotionDetector()
    cap = cv2.VideoCapture(str(source))
    preview = clip = None
    try:
        if not cap.isOpened():
            raise ValueError(f'Cannot open video: {source}')
        fps = cap.get(cv2.CAP_PROP_FPS)
        if not math.isfinite(fps) or fps <= 0 or args.stride / fps >= args.max_gap:
            raise ValueError('Invalid FPS, or sampled frame interval is too large for --max-gap')
        ok, frame = cap.read()
        if not ok:
            raise ValueError('No readable frames in source')
        height, width = frame.shape[:2]
        x1, y1, x2, y2 = args.line
        counter = LineCounter((x1 * (width - 1), y1 * (height - 1)),
                              (x2 * (width - 1), y2 * (height - 1)), max(2, min(width, height) * 0.012))
        tracker = Tracker(width, height, args.max_gap)
        args.out.mkdir(parents=True, exist_ok=False)
        if args.overlay:
            preview = open_writer(args.out / 'overlay.mp4', fps / args.stride, (width, height))
        if args.save_clips:
            (args.out / 'clips').mkdir()
        events, clip_rows = [], []
        totals, vehicle_totals = Counter(), Counter()
        timestamp, frame_i, inferred = -1.0, 0, 0
        previous_bucket = None
        fallback, started = 0, time.perf_counter()
        max_frames = getattr(args, 'max_frames', None)
        max_seconds = getattr(args, 'max_seconds', None)
        source_name = getattr(args, 'source_name', None) or source.name
        truncated = False
        while ok:
            if max_frames is not None and frame_i >= max_frames:
                truncated = True
                break
            end = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000
            if not math.isfinite(end) or end < 0 or end <= timestamp:
                end = timestamp + 1 / fps if frame_i else 0.0
                fallback += 1
            if max_seconds is not None and end >= max_seconds:
                truncated = True
                break
            timestamp = end
            if args.save_clips:
                bucket = int(timestamp / args.save_clips)
                if bucket != previous_bucket:
                    if clip is not None:
                        clip.release()
                    relative = f'clips/clip_{len(clip_rows) + 1:03d}.mp4'
                    clip = open_writer(args.out / relative, fps, (width, height))
                    clip_rows.append([relative, args.camera_id, source_name, args.rights,
                                      frame_i, frame_i, round(timestamp, 3), round(timestamp, 3), fps, width, height])
                    previous_bucket = bucket
                clip.write(frame)
                clip_rows[-1][5] = frame_i
                clip_rows[-1][7] = round(timestamp, 3)
            if frame_i % args.stride == 0:
                tracks = tracker.update(detector(frame), timestamp)
                inferred += 1
                for track in tracks:
                    crossing = counter.observe(track)
                    if crossing:
                        direction, crossing_time = crossing
                        totals[direction] += 1
                        vehicle_totals[track.kind, direction] += 1
                        events.append([args.camera_id, round(crossing_time, 3), frame_i,
                                       track.ident, track.kind, direction])
                if preview is not None:
                    preview.write(draw(frame, tracks, counter, totals))
            frame_i += 1
            ok, frame = cap.read()
        with (args.out / 'events.csv').open('w', encoding='utf-8', newline='') as stream:
            csv_output = csv.writer(stream)
            csv_output.writerow(['camera_id', 'video_seconds', 'confirmed_frame', 'track_id', 'class', 'direction'])
            csv_output.writerows(sorted(events, key=lambda event: event[1]))
        if args.save_clips:
            with (args.out / 'clips.csv').open('w', encoding='utf-8', newline='') as stream:
                csv_output = csv.writer(stream)
                csv_output.writerow(['clip', 'camera_id', 'source', 'rights', 'first_frame', 'last_frame',
                                     'first_video_sec', 'last_video_sec', 'fps', 'width', 'height'])
                csv_output.writerows(clip_rows)
        summary = {
            'source': source_name, 'camera_id': args.camera_id, 'rights': args.rights,
            'detector': 'yolox' if args.model else 'fixture_motion',
            'fps': fps, 'width': width, 'height': height, 'line_normalized': args.line,
            'decoded_frames': frame_i, 'inferred_frames': inferred, 'stride': args.stride,
            'last_frame_seconds': round(timestamp, 3), 'timestamp_fallback_frames': fallback,
            'direction_totals': {key: totals[key] for key in ('negative_to_positive', 'positive_to_negative')},
            'class_totals': [{'class': kind, 'direction': direction, 'count': n}
                             for (kind, direction), n in sorted(vehicle_totals.items())],
            'saved_clips': len(clip_rows), 'elapsed_seconds': round(time.perf_counter() - started, 2),
            'truncated': truncated,
        }
        (args.out / 'summary.json').write_text(json.dumps(summary, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
        return summary
    finally:
        cap.release()
        for writer in (preview, clip):
            if writer is not None:
                writer.release()


def parse_line(value):
    try:
        line = tuple(float(x) for x in value.split(','))
        if len(line) != 4 or not all(0 <= x <= 1 for x in line) or line[:2] == line[2:]:
            raise ValueError
        return line
    except ValueError:
        raise argparse.ArgumentTypeError('Provide x1,y1,x2,y2 in [0, 1], with distinct endpoints') from None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--out', type=Path, required=True, help='new output folder')
    parser.add_argument('--camera-id', required=True)
    parser.add_argument('--line', type=parse_line, default='0.5,0.15,0.5,0.85')
    detectors = parser.add_mutually_exclusive_group(required=True)
    detectors.add_argument('--model', type=Path, help='path to the OpenCV Zoo YOLOX 2022nov ONNX')
    detectors.add_argument('--fixture-motion', action='store_true', help='use only for the synthetic fixture')
    parser.add_argument('--stride', type=int, default=1, help='perform inference on every Nth decoded frame')
    parser.add_argument('--confidence', type=float, default=0.35)
    parser.add_argument('--max-gap', type=float, default=0.65, help='expire unmatched tracks after this many seconds')
    parser.add_argument('--overlay', action='store_true', help='save identifiable frames; only if authorized')
    parser.add_argument('--save-clips', type=float, metavar='SECONDS', help='also export raw, constant-FPS MP4 clips')
    parser.add_argument('--rights', help='rights or license note, required for video outputs')
    args = parser.parse_args()
    if (args.stride < 1 or not 0 < args.confidence < 1 or not math.isfinite(args.max_gap) or args.max_gap <= 0
            or (args.save_clips is not None and (not math.isfinite(args.save_clips) or args.save_clips <= 0))):
        parser.error('invalid stride, confidence, max gap or clip duration')
    if (args.save_clips is not None or args.overlay) and not (args.rights and args.rights.strip()):
        parser.error('--rights is required when saving any video')
    try:
        print(json.dumps(run(args), indent=2, ensure_ascii=False))
    except (OSError, ValueError, cv2.error) as exc:
        parser.exit(1, f'Error: {exc}\n')


if __name__ == '__main__':
    main()
