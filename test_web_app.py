from pathlib import Path
from tempfile import TemporaryDirectory
import time
import unittest

from web_app import create_app, load_live_sources


class WebAppTests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.loaded = 0

        def cameras():
            self.loaded += 1
            return [{'id': '1', 'name': 'CC-003', 'location': 'สี่แยกเพนียดช้าง', 'district': 'พัทยา',
                     'lat': 12.95, 'lng': 100.9, 'state': 'online'}]

        self.client = create_app(self.root / '.local', self.root / 'runs', cameras).test_client()
        self.headers = {'X-Traffic-UI': '1'}

    def test_page_and_cached_directory(self):
        self.assertIn(b'Traffic Lab', self.client.get('/').data)
        self.assertEqual(self.client.get('/api/cameras').json['items'][0]['name'], 'CC-003')
        self.assertFalse(self.client.get('/api/cameras').json['stale'])
        self.assertEqual(self.loaded, 1)

    def test_live_camera_link_opens_official_site_in_new_tab(self):
        html = self.client.get('/').get_data(as_text=True)
        self.assertIn('id="live-handoff" hidden', html)
        self.assertIn('id="official-live" href="https://livestream.pattaya.go.th/" target="_blank"', html)
        self.assertNotIn('<iframe', html)

    def test_configured_feeds_use_allowlist_and_do_not_publish_urls_in_directory(self):
        config = self.root / 'feeds.json'
        url = 'https://video.example.invalid/authorized.m3u8'
        config.write_text('{"1": {"kind": "hls", "url": "%s"}}' % url, encoding='utf-8')
        camera_loader = lambda: [{'id': '1', 'name': 'test camera'}, {'id': '2', 'name': 'other camera'}]
        client = create_app(camera_loader=camera_loader, live_sources=load_live_sources(config)).test_client()
        directory = client.get('/api/cameras').json['items']
        self.assertTrue(directory[0]['live_ready'])
        self.assertNotIn('url', directory[0])
        self.assertFalse(directory[1]['live_ready'])
        self.assertIn(b'hls.min.js', client.get('/').data)
        self.assertEqual(client.get('/api/live-feed/1').json, {'kind': 'hls', 'url': url})
        self.assertEqual(client.get('/api/live-feed/2').status_code, 404)
        config.write_text('{"1": {"kind": "hls", "url": "javascript:alert(1)"}}', encoding='utf-8')
        with self.assertRaises(ValueError):
            load_live_sources(config)

    def test_rejects_unconfirmed_upload_and_bad_line(self):
        self.assertEqual(self.client.post('/api/jobs', data={'mode': 'demo'}).status_code, 403)
        result = self.client.post('/api/jobs', headers=self.headers, data={'mode': 'upload'})
        self.assertEqual(result.status_code, 400)
        self.assertIn('ยืนยันสิทธิ์', result.json['message'])
        result = self.client.post('/api/jobs', headers=self.headers, data={'mode': 'demo', 'line': '0,0,0,0'})
        self.assertEqual(result.status_code, 400)

    def test_demo_from_preview_to_downloads(self):
        frame = self.client.get('/api/demo-frame')
        self.assertEqual(frame.mimetype, 'image/png')
        response = self.client.post('/api/jobs', headers=self.headers, data={'mode': 'demo', 'export': '1'})
        self.assertEqual(response.status_code, 202)
        url = f'/api/jobs/{response.json["id"]}'
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            job = self.client.get(url).json
            if job['state'] != 'running':
                break
            time.sleep(0.02)
        self.assertEqual(job['state'], 'done')
        self.assertEqual(sum(job['summary']['direction_totals'].values()), 4)
        self.assertEqual(job['summary']['saved_clips'], 2)
        for path in ['events.csv', 'clips/clip_001.mp4']:
            with self.client.get(f'{url}/files/{path}') as download:
                self.assertEqual(download.status_code, 200)
                self.assertIn('attachment', download.headers['Content-Disposition'])
        self.assertEqual(self.client.get(f'{url}/files/unknown.mp4').status_code, 404)


if __name__ == '__main__':
    unittest.main()
