from pathlib import Path
import tempfile
import unittest

import cv2
import numpy as np

from redact import Redactor, parse_region, redact_file


def noisy(width=320, height=180):
    return np.random.default_rng(1).integers(0, 256, (height, width, 3), dtype=np.uint8)


class RedactTests(unittest.TestCase):
    def test_region_is_blurred_and_rest_untouched(self):
        frame = noisy()
        original = frame.copy()
        out = Redactor([(0.5, 0.5, 0.25, 0.25)]).apply(frame)
        self.assertTrue(np.array_equal(out[:80], original[:80]))
        self.assertLess(out[90:135, 160:240].std(), original[90:135, 160:240].std() / 4)

    def test_photo_copy_keeps_original(self):
        with tempfile.TemporaryDirectory() as tmp:
            src, dst = Path(tmp, 'a.png'), Path(tmp, 'b.png')
            cv2.imwrite(str(src), noisy())
            before = src.read_bytes()
            redact_file(src, dst, Redactor([(0, 0, 1, 1)]))
            self.assertEqual(src.read_bytes(), before)
            self.assertLess(cv2.imread(str(dst)).std(), 20)
            with self.assertRaises(ValueError):
                redact_file(src, dst, Redactor([(0, 0, 1, 1)]))
            with self.assertRaises(ValueError):
                redact_file(src, src, Redactor([(0, 0, 1, 1)]))

    def test_video_copy_has_all_frames(self):
        with tempfile.TemporaryDirectory() as tmp:
            src, dst = Path(tmp, 'a.mp4'), Path(tmp, 'b.mp4')
            writer = cv2.VideoWriter(str(src), cv2.VideoWriter_fourcc(*'mp4v'), 10, (320, 180))
            for _ in range(8):
                writer.write(noisy())
            writer.release()
            self.assertEqual(redact_file(src, dst, Redactor([(0, 0, 1, 1)])), 8)
            cap = cv2.VideoCapture(str(dst))
            ok, frame = cap.read()
            cap.release()
            self.assertTrue(ok)
            self.assertLess(frame.std(), 25)

    def test_bad_regions_rejected(self):
        for value in ('1,0,1,1', '0.5,0.5,0.6,0.1', 'a,b,c,d', '0,0,0,1'):
            with self.assertRaises(Exception):
                parse_region(value)

    def test_auto_faces_loads_and_runs(self):
        out = Redactor(auto_faces=True).apply(noisy())
        self.assertEqual(out.shape, (180, 320, 3))


if __name__ == '__main__':
    unittest.main()
