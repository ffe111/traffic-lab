import csv
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import cv2

from make_demo import generate
from traffic_pipeline import Detection, LineCounter, Tracker


class CountingTests(unittest.TestCase):
    def test_deadband_and_once_per_track(self):
        tracker = Tracker(100, 100, 0.6)
        line = LineCounter((50, 0), (50, 100), 2)
        events = []
        for i, x in enumerate([42, 46, 49, 51, 54, 51, 47, 44]):
            (track,) = tracker.update([Detection((x - 2, 40, x + 2, 50), 'car')], i / 10)
            if event := line.observe(track):
                events.append(event)
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0][0], 'positive_to_negative')
        self.assertAlmostEqual(events[0][1], 0.25)

    def test_track_does_not_count_across_dropout(self):
        tracker = Tracker(100, 100, 0.6)
        line = LineCounter((50, 0), (50, 100), 2)
        (before,) = tracker.update([Detection((43, 40, 47, 50), 'car')], 0.0)
        (after,) = tracker.update([Detection((53, 40, 57, 50), 'car')], 0.7)
        self.assertNotEqual(before.ident, after.ident)
        self.assertIsNone(line.observe(before))
        self.assertIsNone(line.observe(after))

    def test_synthetic_clip_export_and_counts(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source, out = root / 'fixture.mp4', root / 'output'
            generate(source)
            base = [sys.executable, str(Path(__file__).with_name('traffic_pipeline.py')), str(source),
                    '--out', str(out), '--camera-id', 'fixture', '--fixture-motion']
            invalid = subprocess.run([*base, '--save-clips', '4'], capture_output=True, text=True)
            self.assertNotEqual(invalid.returncode, 0)
            self.assertIn('--rights is required', invalid.stderr)
            self.assertFalse(out.exists())
            subprocess.run([*base, '--save-clips', '4', '--rights', 'synthetic'], check=True, capture_output=True)
            with (out / 'events.csv').open(newline='', encoding='utf-8') as stream:
                events = list(csv.DictReader(stream))
            directions = [event['direction'] for event in events]
            self.assertEqual(directions.count('negative_to_positive'), 2)
            self.assertEqual(directions.count('positive_to_negative'), 2)
            self.assertEqual(len({event['track_id'] for event in events}), 4)
            with (out / 'clips.csv').open(newline='', encoding='utf-8') as stream:
                clips = list(csv.DictReader(stream))
            self.assertEqual([(r['first_frame'], r['last_frame']) for r in clips], [('0', '79'), ('80', '159')])
            for row in clips:
                video = cv2.VideoCapture(str(out / row['clip']))
                try:
                    self.assertTrue(video.isOpened())
                    self.assertEqual(int(video.get(cv2.CAP_PROP_FRAME_COUNT)), 80)
                finally:
                    video.release()
            self.assertFalse((out / 'overlay.mp4').exists())


if __name__ == '__main__':
    unittest.main()
