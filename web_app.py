"""Local-only UI for clip analysis and browser playback of configured feeds."""

import argparse
from io import BytesIO
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from threading import Lock, Thread
import time
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from uuid import uuid4

import cv2
from flask import Flask, abort, jsonify, render_template, request, send_file, send_from_directory
from werkzeug.utils import secure_filename

from make_demo import generate
from traffic_pipeline import parse_line, run

ROOT = Path(__file__).resolve().parent
MAP_API = 'https://livestream.pattaya.go.th/kapi/live/map'
FORMATS = {'.mp4', '.mov', '.webm'}
ARTIFACT = re.compile(r'(?:events\.csv|summary\.json|clips\.csv|clips/clip_\d{3}\.mp4)\Z')


def fetch_cameras():
    with urlopen(Request(MAP_API, headers={'Accept': 'application/json'}), timeout=8) as response:
        items = json.loads(response.read(2_000_000))['details']['items']
    if not isinstance(items, list):
        raise ValueError('Expected a camera list')
    cameras = []
    for item in items:
        if not isinstance(item, dict) or not item.get('id'):
            continue
        try:
            lat, lng = float(item['lat']), float(item['lng'])
        except (TypeError, ValueError, KeyError):
            lat, lng = None, None
        if lat is not None and (not -90 <= lat <= 90 or not -180 <= lng <= 180 or (lat, lng) == (0, 0)):
            lat, lng = None, None
        state = item.get('monitorState')
        cameras.append({'id': str(item['id']), 'name': str(item.get('name') or item['id']),
                        'location': str(item.get('location') or ''), 'district': str(item.get('district') or ''),
                        'lat': lat, 'lng': lng, 'state': state if state in ('online', 'offline') else 'unknown'})
    return cameras


def load_live_sources(config):
    """Read an operator-supplied allowlist of camera IDs and authorized browser URLs."""
    sources = json.loads(config.read_text(encoding='utf-8-sig'))
    if not isinstance(sources, dict):
        raise ValueError('Live config must map camera IDs to stream objects')
    for camera_id, entry in sources.items():
        if (not camera_id or '/' in camera_id or not isinstance(entry, dict)
                or entry.get('kind') not in ('hls', 'video') or not isinstance(entry.get('url'), str)):
            raise ValueError(f'Invalid live source entry for {camera_id}')
        url = entry['url']
        parts = urlsplit(url)
        if (any(ch.isspace() or not ch.isprintable() for ch in url) or '\\' in url
                or not parts.hostname or parts.username is not None or parts.password is not None
                or (parts.scheme != 'https' and not (parts.scheme == 'http' and parts.hostname in ('127.0.0.1', 'localhost')))):
            raise ValueError(f'Feed for {camera_id} must be an HTTPS URL or loopback HTTP URL without credentials')
    return {key: {'kind': entry['kind'], 'url': entry['url']} for key, entry in sources.items()}


def create_app(local_dir=ROOT / '.local', run_root=ROOT / 'runs' / 'web', camera_loader=fetch_cameras, live_sources=None):
    app = Flask(__name__)
    app.config.update(MAX_CONTENT_LENGTH=101 * 1024**2, TRUSTED_HOSTS=['127.0.0.1', 'localhost'])
    live_sources = live_sources or {}
    has_hls = any(entry['kind'] == 'hls' for entry in live_sources.values())
    model = local_dir / 'yolox.onnx'
    demo = local_dir / 'web-demo.mp4'
    camera_lock, demo_lock, worker_slot, job_lock = Lock(), Lock(), Lock(), Lock()
    camera_cache = {'items': None, 'time': 0}
    jobs = {}

    def prepare_demo():
        with demo_lock:
            if not demo.is_file():
                generate(demo)
        return demo

    def execute(job_id, options, temporary):
        try:
            if options.model is None:
                options.source = prepare_demo()
            summary = run(options)
            artifacts = ['events.csv', 'summary.json']
            if summary['saved_clips']:
                artifacts += ['clips.csv'] + [f'clips/clip_{i:03}.mp4' for i in range(1, summary['saved_clips'] + 1)]
            outcome = {'state': 'done', 'summary': summary, 'files': artifacts}
        except Exception:
            app.logger.exception('Traffic job failed')
            outcome = {'state': 'error', 'message': 'ประมวลผลไม่สำเร็จ ตรวจสอบว่าไฟล์วิดีโอและโมเดลเปิดได้'}
        finally:
            try:
                if temporary is not None:
                    temporary.cleanup()
            except OSError:
                app.logger.exception('Could not delete the temporary upload')
                outcome = {'state': 'error', 'message': 'ลบไฟล์อัปโหลดชั่วคราวไม่สำเร็จ โปรดตรวจบันทึกของโปรแกรม'}
            finally:
                with job_lock:
                    jobs[job_id] = outcome
                worker_slot.release()

    @app.after_request
    def private_defaults(response):
        response.headers['X-Content-Type-Options'] = 'nosniff'
        if request.path.startswith('/api/'):
            response.headers['Cache-Control'] = 'no-store'
        return response

    @app.errorhandler(413)
    def too_big(_error):
        return jsonify(message='ไฟล์ใหญ่เกิน 100 MB'), 413

    @app.get('/')
    def index():
        return render_template('traffic.html', model_ready=model.is_file(), has_hls=has_hls)

    @app.get('/api/cameras')
    def cameras():
        with camera_lock:
            if time.monotonic() - camera_cache['time'] < 300 and camera_cache['items'] is not None:
                return jsonify(items=camera_cache['items'], stale=False)
            try:
                items = camera_loader()
            except (OSError, ValueError, KeyError, TypeError):
                if camera_cache['items'] is not None:
                    return jsonify(items=camera_cache['items'], stale=True)
                return jsonify(message='โหลดรายการจากเมืองพัทยาไม่ได้ ลองใหม่ได้ หรือใช้โหมดทดสอบคลิปต่อได้เลย'), 502
            items = [dict(item, live_ready=item['id'] in live_sources) for item in items]
            camera_cache.update(items=items, time=time.monotonic())
            return jsonify(items=items, stale=False)

    @app.get('/api/live-feed/<camera_id>')
    def live_feed(camera_id):
        entry = live_sources.get(camera_id)
        if entry is None:
            return jsonify(message='ยังไม่ได้ตั้งค่าสตรีมให้กล้องนี้'), 404
        return jsonify(entry)

    @app.get('/api/demo-frame')
    def demo_frame():
        cap = cv2.VideoCapture(str(prepare_demo()))
        try:
            cap.set(cv2.CAP_PROP_POS_FRAMES, 33)
            ok, frame = cap.read()
            if not ok:
                abort(500)
            ok, png = cv2.imencode('.png', frame)
            if not ok:
                abort(500)
            return send_file(BytesIO(png.tobytes()), mimetype='image/png')
        finally:
            cap.release()

    @app.post('/api/jobs')
    def submit():
        # The local UI sets this header. Cross-site HTML forms cannot set it.
        if request.headers.get('X-Traffic-UI') != '1':
            abort(403)
        mode = request.form.get('mode')
        if mode not in ('demo', 'upload'):
            return jsonify(message='เลือกคลิปสาธิตหรือไฟล์วิดีโอ'), 400
        is_demo = mode == 'demo'
        try:
            line = parse_line(request.form.get('line', '0.5,0.15,0.5,0.85'))
        except argparse.ArgumentTypeError:
            return jsonify(message='เส้นนับต้องมีจุดต้นและปลายคนละจุดในภาพ'), 400
        camera_id = 'demo-01' if is_demo else (request.form.get('camera_id', '').strip() or 'local-01')
        if not camera_id.isprintable() or len(camera_id) > 100 or not camera_id[0].isalnum():
            return jsonify(message='รหัสกล้องต้องขึ้นต้นด้วยตัวอักษรหรือตัวเลขและไม่เกิน 100 ตัวอักษร'), 400
        export = request.form.get('export') == '1'
        rights = 'synthetic fixture' if is_demo else request.form.get('rights', '').strip()
        if not is_demo and request.form.get('authorized') != '1':
            return jsonify(message='กรุณายืนยันสิทธิ์ประมวลผลไฟล์ก่อน'), 400
        if not is_demo and export and (not rights or not rights[0].isalnum() or len(rights) > 350):
            return jsonify(message='ระบุสิทธิ์บันทึกคลิป (ไม่เกิน 350 ตัวอักษร)'), 400
        if not export and not is_demo:
            rights = None
        upload = None if is_demo else request.files.get('video')
        filename = secure_filename(upload.filename or '') if upload is not None else ''
        # Keep the container extension even when the original name is entirely non-ASCII.
        suffix = Path(upload.filename or '').suffix.lower() if upload is not None else ''
        if not is_demo and (not model.is_file() or upload is None or suffix not in FORMATS):
            return jsonify(message='ต้องมีโมเดล YOLOX และเลือกไฟล์ MP4, WebM หรือ MOV'), 400
        if not worker_slot.acquire(blocking=False):
            return jsonify(message='กำลังประมวลผลอีกงาน ลองใหม่เมื่องานนั้นเสร็จ'), 409
        temporary = None
        job_id = uuid4().hex
        try:
            source = demo
            if upload is not None:
                temporary = TemporaryDirectory(prefix='traffic-upload-')
                source = Path(temporary.name) / f'input{suffix}'
                upload.save(source)
                if not 0 < source.stat().st_size <= 100 * 1024**2:
                    temporary.cleanup()
                    worker_slot.release()
                    return jsonify(message='ไฟล์ต้องมีขนาดระหว่าง 1 byte ถึง 100 MB'), 400
            options = argparse.Namespace(
                source=source, model=None if is_demo else model, out=run_root / job_id, camera_id=camera_id,
                line=line, stride=1 if is_demo else 3, confidence=0.35, max_gap=0.65, overlay=False,
                save_clips=(4 if is_demo else 30) if export else None, rights=rights,
                max_frames=5400, max_seconds=120,
                source_name=None if is_demo else (filename if Path(filename).suffix else f'upload{suffix}'),
            )
            with job_lock:
                if len(jobs) >= 24:
                    first = next((key for key, job in jobs.items() if job['state'] != 'running'), None)
                    if first is not None:
                        del jobs[first]
                jobs[job_id] = {'state': 'running'}
            Thread(target=execute, args=(job_id, options, temporary), daemon=True).start()
        except Exception:
            if temporary is not None:
                temporary.cleanup()
            worker_slot.release()
            with job_lock:
                jobs.pop(job_id, None)
            app.logger.exception('Could not start the traffic job')
            return jsonify(message='เริ่มงานไม่ได้'), 500
        return jsonify(id=job_id), 202

    @app.get('/api/jobs/<job_id>')
    def job_status(job_id):
        with job_lock:
            job = jobs.get(job_id)
        if job is None:
            return jsonify(message='ไม่พบงานนี้'), 404
        return jsonify(job)

    @app.get('/api/jobs/<job_id>/files/<path:name>')
    def download(job_id, name):
        with job_lock:
            job = jobs.get(job_id, {})
        if not ARTIFACT.fullmatch(name) or name not in job.get('files', []):
            abort(404)
        return send_from_directory(run_root / job_id, name, as_attachment=True)

    return app


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8765)
    parser.add_argument('--live-config', type=Path, help='JSON allowlist of authorized browser video feeds')
    options = parser.parse_args()
    try:
        sources = load_live_sources(options.live_config) if options.live_config else {}
    except (OSError, ValueError) as exc:
        parser.error(f'Invalid --live-config: {exc}')
    create_app(live_sources=sources).run(host='127.0.0.1', port=options.port, debug=False)
