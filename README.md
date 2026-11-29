# Traffic Lab

**English** · [ภาษาไทย](README.th.md)

Traffic Lab is a Windows desktop app for building traffic-video datasets from public city cameras you are allowed to record. It shows the City of Pattaya CCTV website next to a control panel. You click a camera on the site, press a button, and Traffic Lab saves a photo or an MP4 clip to your own disk. You can record up to four cameras at the same time.

**Why it exists.** Collecting a traffic dataset from city CCTV usually means screen recorders, browser developer tools, or hand-written stream scripts. Traffic Lab replaces that with one app. Open it, click a camera on the city's own website, and save the photo or clip. It needs no developer tools and no command line for daily use. The result is a folder of labelled photos and clips with `metadata.json`, ready to feed a traffic-analysis dataset.

The repository also holds an offline Python pipeline that counts vehicles crossing a line in a video file, a local web page for trying it, and a tool that blurs a copy of a recording.

> **Responsible use.** Record only the cameras and time windows that the camera operator allows. Being listed on the website does not grant permission. Recordings are **not** blurred and are **not** uploaded. Traffic Lab is not affiliated with the City of Pattaya. See [Responsible use](#responsible-use).

![Traffic Lab next to the Pattaya CCTV website](docs/images/studio-overview.png)

The left panel is Traffic Lab. The right side is the city's own website, shown as it is. The screenshot shows the website's idle state, with no live video, on purpose.

## Contents

- [What you can do](#what-you-can-do)
- [Quick start](#quick-start)
- [How to record several cameras at once](#how-to-record-several-cameras-at-once)
- [How to find your recordings](#how-to-find-your-recordings)
- [How to blur a recording](#how-to-blur-a-recording)
- [How to count vehicles in a video file](#how-to-count-vehicles-in-a-video-file)
- [Reference](#reference)
- [How it works](#how-it-works)
- [Tests](#tests)
- [Troubleshooting](#troubleshooting)
- [Project layout](#project-layout)
- [Responsible use](#responsible-use)
- [License](#license)

## What you can do

| Part | What it does | Start it with |
| --- | --- | --- |
| **Capture Studio** | Click a camera on the Pattaya CCTV site, take photos, record clips, record several cameras at once, browse and mark your recordings. | `npm run studio` |
| **Single-camera viewer** | An older, smaller window for one camera code. Menu-driven. | `npm start -- CC-003` |
| **Clip counter** | Detects, tracks, and counts vehicles that cross a line in a video file. Writes CSV and JSON. | `python traffic_pipeline.py` |
| **Local web page** | A map and a file upload page for the clip counter. Runs on your machine only. | `python web_app.py` |
| **Blur tool** | Writes a blurred copy of a photo or clip. | `python redact.py` |

The Studio interface is in Thai. The table in [Studio labels](#studio-labels) translates each label.

## Quick start

You will install the app and record one photo and one clip from a simulated camera. Nothing touches a real camera in this tutorial.

You need Windows, [Node.js](https://nodejs.org/) (tested with 24), and a network connection for `npm ci`.

1. Clone the repository and install the dependencies.

	```powershell
	git clone https://github.com/ffe111/traffic-lab.git traffic-lab
	cd traffic-lab
	npm ci
	```

2. Start Capture Studio.

	```powershell
	npm run studio
	```

	You can also double-click `Open Traffic Lab.cmd`. A window opens with the control panel on the left and the Pattaya CCTV website on the right.

3. Click **ลองกล้องจำลอง** (Try the simulated camera). The right side switches to a local test page with two simulated cameras, `SIM-001` and `SIM-002`. These cameras are drawings of cars, sent over WebRTC on your own machine.

4. Click the `SIM-001` button on the test page. The left panel changes to the camera you clicked and, after a second or two, shows **พร้อมบันทึก** (ready to record).

	![The panel follows the camera you clicked](docs/images/camera-ready.png)

5. Click **ถ่ายภาพนิ่ง** (take a still photo). The photo appears at the bottom of the left panel, under **คลังไฟล์บันทึก** (recordings library).

6. Click **● เริ่มอัด** (start recording). `SIM-001` moves into the **กำลังอัดอยู่** (recording now) box, and the right side reloads so that you can pick another camera.

7. Click `SIM-002`, wait for **พร้อมบันทึก**, and click **● เริ่มอัด** again. Two cameras now record at the same time.

8. Click **■ หยุดและบันทึก** (stop and save) next to each camera. Each clip appears in the library.

Simulated files go to `Videos\Traffic Lab Demo\`. Real camera files go to `Videos\Traffic Lab Dataset\`. The two folders never mix.

To use real cameras, click **กลับไปกล้องพัทยา** (back to the Pattaya cameras) and read [Responsible use](#responsible-use) first.

## How to record several cameras at once

![One camera records in the background while another is ready](docs/images/multi-recording.png)

1. Click a camera in the website's list, or click its pin on the map. The left panel shows the camera code and place name.
2. Wait for **พร้อมบันทึก**. The buttons stay disabled until the video is playing and the panel is sure which camera it belongs to.
3. Click **● เริ่มอัด**. The camera keeps recording in the background, and the right side reloads.
4. Click the next camera and click **● เริ่มอัด** again. Repeat until you reach four cameras.
5. Click **■ หยุดและบันทึก** next to a camera to save its clip. The others keep recording.

If you close the window while recording, Traffic Lab saves every clip in progress first.

Clips are MP4 files in the *fragmented* form that the browser's recorder writes. Players, editors, and OpenCV open them. A few players show no total length or seek poorly. If that matters, remux the file without re-encoding, for example with `ffmpeg -i clip.mp4 -c copy fixed.mp4`. Clips recorded by earlier versions are WebM and still appear in the library.

A clip stops by itself after 60 seconds. To record longer, start a new clip.

If you start a recording and the signal drops, Traffic Lab discards that clip and shows a message. It never saves half a clip. Other cameras are not affected.

## How to find your recordings

The **คลังไฟล์บันทึก** section at the bottom of the left panel lists your recordings, newest first.

- Filter by camera with **กล้อง**, or by day with **วันที่บันทึก**. Days use your computer's time zone.
- Click a recording to open the file in your default player or image viewer.
- Click **คัดคลิป** (shortlist clip) to mark a video. Turn on **เฉพาะคลิปที่คัดไว้** (shortlisted only) to show only marked videos. Marks survive a restart. Marking never changes the video or its `metadata.json`.
- Click **เปิดโฟลเดอร์ชุดจริง** (open the real-data folder) to open the folder in Windows Explorer.

## How to blur a recording

`redact.py` writes a blurred **copy**. It never changes the original and never overwrites an existing file.

```powershell
python -m pip install -r requirements.txt
python redact.py photo.png blurred.png --region 0.40,0.60,0.20,0.10
python redact.py clip.mp4 blurred.mp4 --region 0.40,0.60,0.20,0.10 --auto-faces
```

- `--region X,Y,W,H` blurs a box. The four numbers are fractions of the frame from 0 to 1, measured from the top-left corner. Repeat the option for more boxes. This is the reliable method.
- `--auto-faces` also blurs faces that an OpenCV Haar cascade finds. It misses small, turned, and partly hidden faces. Treat it as a helper, not a guarantee.
- Thai licence plates have no bundled detector. Cover them with `--region`.
- A clip becomes an MP4 without sound, so name the output `.mp4`.

Check every blurred file by eye before you share it. The Studio has no blur button yet.

## How to count vehicles in a video file

This part works on files you already have the right to use. It does not connect to any camera.

1. Install the Python dependencies. Tested with Python 3.14 and OpenCV 4.14 on Windows. No separate FFmpeg is needed.

	```powershell
	python -m pip install -r requirements.txt
	```

2. Try the pipeline on a generated clip. It uses a simple motion detector, not AI.

	```powershell
	python make_demo.py .local/demo.mp4
	python traffic_pipeline.py .local/demo.mp4 --fixture-motion --out runs/demo --camera-id demo-01 --save-clips 4 --overlay --rights "synthetic fixture"
	```

	Expected result: 2 vehicles left to right, 2 right to left, 1 vehicle outside the line is ignored, and 2 clips of 4 seconds. Change `--out` if you run it again.

3. To run YOLOX on a real clip, download the model once. It is YOLOX-s from the [OpenCV Zoo](https://github.com/opencv/opencv_zoo/tree/main/models/object_detection_yolox) under Apache 2.0.

	```powershell
	New-Item -ItemType Directory -Force .local | Out-Null
	curl.exe -fL "https://huggingface.co/opencv/object_detection_yolox/resolve/78c368f74ce73ee28fc7a1be418a598c71b58b52/object_detection_yolox_2022nov.onnx" -o .local/yolox.onnx
	Get-FileHash .local/yolox.onnx -Algorithm SHA256
	```

	The SHA-256 must be `c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063`.

4. Run it.

	```powershell
	python traffic_pipeline.py input.mp4 --model .local/yolox.onnx --out runs/sample-01 --camera-id intersection-01 --line 0.5,0.2,0.5,0.9 --stride 3
	```

To try the same pipeline in a browser, run `python web_app.py` and open <http://127.0.0.1:8765>. Search for a camera or click a pin, pick the demo clip or one of your files, draw the line on the preview, run, and download the results.

## Reference

### Studio limits

| Item | Value |
| --- | --- |
| Simultaneous recordings | 4, one per camera |
| Clip length | 60 seconds, then the clip saves by itself |
| Clip size | 32 MB |
| Video | MP4 (H.264), no sound. WebM (VP8 or VP9) only on a machine with no H.264 encoder. |
| Photo | PNG, at the camera's resolution |
| Second window | A second launch brings the running window forward |

### Studio labels

| Thai label | Meaning |
| --- | --- |
| กล้องที่เปิดอยู่ | The camera that is open now |
| ยังไม่ได้เลือกกล้อง | No camera selected |
| พร้อมบันทึก | Ready to record |
| ถ่ายภาพนิ่ง | Take a still photo |
| ● เริ่มอัด | Start recording |
| กำลังอัดอยู่ | Recording now |
| ■ หยุดและบันทึก | Stop and save |
| โหลดเว็บใหม่ | Reload the website |
| ลองกล้องจำลอง | Try the simulated cameras |
| กลับไปกล้องพัทยา | Back to the Pattaya cameras |
| คลังไฟล์บันทึก | Recordings library |
| คัดคลิป / คัดไว้แล้ว | Shortlist a clip / shortlisted |
| เปิดโฟลเดอร์ชุดจริง / ชุดจำลอง | Open the real-data / simulated-data folder |

### Where files go

Traffic Lab writes under the Windows **Videos** folder.

| Folder | Content |
| --- | --- |
| `Videos\Traffic Lab Dataset\` | Recordings from real cameras |
| `Videos\Traffic Lab Demo\` | Recordings from the simulated cameras. `metadata.json` has `"synthetic": true`. |

Each recording is one folder named `<CAMERA>_<UTC time>_<8 hex characters>`, for example `CC-003_2026-11-29T08-03-12-418Z_1f9c2a7e`. It holds one media file and a `metadata.json`.

| File | Content |
| --- | --- |
| `frame.png` or `clip.mp4` | The photo or the clip. A WebM fallback is named `clip.webm`. |
| `metadata.json` | See the next table |
| `.selected` | Present when you shortlisted the clip. Empty marker file. |

`metadata.json` fields:

| Field | Meaning |
| --- | --- |
| `camera_id` | Camera code, such as `CC-003` |
| `kind` | `photo` or `video` |
| `filename` | `frame.png`, `clip.mp4`, or `clip.webm` |
| `started_at_utc`, `ended_at_utc` | UTC times. Equal for a photo. |
| `width`, `height` | Frame size in pixels |
| `bytes` | File size |
| `audio` | Always `false` |
| `redacted` | Always `false`. Blur is a separate step. |
| `synthetic` | `true` for simulated cameras |

### Clip counter options

```text
python traffic_pipeline.py SOURCE --out DIR --camera-id ID (--model ONNX | --fixture-motion) [options]
```

| Option | Default | Meaning |
| --- | --- | --- |
| `--out DIR` | required | New output folder. The run fails if it exists. |
| `--camera-id ID` | required | Label written to the results. |
| `--model PATH` | | YOLOX ONNX file. |
| `--fixture-motion` | | Motion detector for the synthetic clip only. Not AI. |
| `--line x1,y1,x2,y2` | `0.5,0.15,0.5,0.85` | Counting line as fractions from the top-left corner. |
| `--stride N` | `1` | Run detection on every Nth frame. Output keeps every frame. |
| `--confidence C` | `0.35` | Detection threshold, between 0 and 1. |
| `--max-gap S` | `0.65` | Drop an unmatched track after S seconds. |
| `--save-clips S` | off | Export raw MP4 clips of S seconds. Needs `--rights`. |
| `--overlay` | off | Write an MP4 with boxes and the line. Needs `--rights`. |
| `--rights TEXT` | | License or permission note. Required for any video output. |

For a vertical line drawn top to bottom, `positive_to_negative` means left to right and `negative_to_positive` means right to left. Swapping the two end points swaps the labels.

Outputs:

- `events.csv` has one row per crossing: video time, frame, track ID, vehicle type, and direction. Track IDs only mean something within one run.
- `summary.json` has the totals, video details, and the number of frames processed. Times come from the frame rate, not from video timestamps.
- `clips.csv` (with `--save-clips`) ties each clip to a frame range in the source.

The model knows `car`, `motorcycle`, `bus`, `truck`, and `bicycle`. It has no separate `pickup` or `van` class. The tracker is a prototype and can swap IDs when vehicles block each other. `events.csv` is a prediction, not ground truth. Check it against human counts before you use it to measure anything.

Smoke test on a real clip: [Street traffic.webm](https://commons.wikimedia.org/wiki/File:Street_traffic.webm) by Editor, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), from Wikimedia Commons. With the 480p version, 350 of 1,050 frames were processed and 9 crossings were found. Nobody checked them against a human count, so this is not an accuracy figure.

```powershell
curl.exe -fL "https://upload.wikimedia.org/wikipedia/commons/transcoded/7/70/Street_traffic.webm/Street_traffic.webm.480p.vp9.webm" -o .local/street-traffic-480p.webm
python traffic_pipeline.py .local/street-traffic-480p.webm --model .local/yolox.onnx --out runs/commons --camera-id commons-street --stride 3 --line 0.50,0.35,0.50,0.97 --rights "Street traffic.webm, Editor, CC BY 3.0; Wikimedia Commons"
```

### Local web page

`python web_app.py [--port PORT] [--live-config FILE]` serves <http://127.0.0.1:8765> by default.

- Uploads are limited to 100 MB. A run processes at most 120 seconds or 5,400 frames, one job at a time. The result tells you when it cut a video short.
- Results go to `runs/web/`. A download link works while the job is among the most recent in the running process. Files stay on disk until you delete them.
- The camera list comes from the city's map API, which returns coordinates, codes, places, and status only. It is cached in memory for 5 minutes and needs the network. Clip analysis works without it.
- To play a live feed in the page, copy `live_sources.example.json` to `.local/live_sources.json`, replace the example URL with one that the camera owner allows you to open in a browser, and start with `--live-config .local/live_sources.json`. The key is a camera `id` from `/api/cameras`. Use `"kind": "hls"` or `"kind": "video"`.
- The browser connects straight to the feed, so the feed must allow CORS from `http://127.0.0.1:8765`. Do not put passwords or long-lived tokens in the URL, because the URL goes to the browser. No real Pattaya stream URL ships with this project.
- The page runs on your machine only. Do not expose it to a network.

### Commands

| Command | What it does |
| --- | --- |
| `npm run studio` | Start Capture Studio |
| `npm start -- CC-003 [--record]` | Start the single-camera viewer. `--record` adds the **บันทึก Dataset** menu. |
| `npm run demo` | Start the single-camera viewer on the simulated camera |
| `npm test` | Run the Node unit tests |
| `npm run test:desktop` | Run the simulated-camera capture test in Electron |
| `npm run test:studio` | Run the Studio end-to-end test on simulated cameras |
| `npm run test:studio -- --live` | Click real cameras on the live site and check that the panel follows. Saves nothing. |
| `npm run docs:screenshots` | Rebuild the images in `docs/images/` |
| `python -m unittest -v` | Run the Python tests |

## How it works

**The panel follows what you click.** The website is a normal web page inside the app. Traffic Lab cannot see your mouse, so every half second it looks at the page. It reads the active row in the camera list, or the title of the map popup that holds the playing video. Whichever one contains the playing video names the camera. A clip is saved with that code, so a code and a picture cannot drift apart.

**Buttons wait for a new picture.** When you click another camera, the old picture may keep playing for a moment. Traffic Lab remembers the old stream. It enables the buttons only when a different stream shows up and its time moves forward. That is why the buttons go grey for a second after each click.

**Recording hands the page to a background recorder.** The website shows one camera per page. If recording used the page you browse with, your next click would end the clip. Instead, **● เริ่มอัด** hides the page that is recording and opens a fresh copy of the website for you. Each recording page keeps its own connection, so cost grows with the number of cameras. Four pages at once kept playing on the test machine, but that test only watched video and did not record. Other machines and networks may differ.

**Recording never touches the website's code or network.** Traffic Lab reads the picture from the video element that is already on screen and encodes it with the browser's `MediaRecorder`. It records the video track only, never sound or the screen. It does not call the camera service, does not fetch stream URLs, and does not change headers. The page runs in a sandbox with no Node.js access, and downloads, permission prompts, popups, and navigation away from the camera site are blocked.

**A source check guards every save.** Before a photo or the start of a clip, the app confirms that the video element, its stream, and its live track are the ones it verified. During a clip it checks every 250 ms. If any check fails, the clip is thrown away. A photo or clip is written to a temporary folder first and renamed into place only when complete, so a crash cannot leave a half-written recording.

**Why simulated cameras exist.** They let you and the test suite exercise the whole capture path, including signal loss, without touching a real camera. Their files are marked `synthetic: true` and stored apart from real data.

## Tests

```powershell
npm test
npm run test:desktop
npm run test:studio
npm run test:studio -- --live
python -m unittest -v
```

`npm run test:studio` covers: the panel following a click, a fast switch not mislabelling a picture, a photo, two clips recorded at the same time, stopping them one by one, signal loss during a background recording, library filters, a clip mark that survives a restart, and decoding every saved file.

`npm run test:studio -- --live` needs the network. It clicks a camera in the list, a second camera in the list, and a map pin, and checks that the panel follows each one. It saves nothing.

`npm run test:studio -- --live-capture` records two real cameras at once for about 5 seconds. Set `TRAFFIC_SECOND_CAMERA` to a second camera you may record. The first is `CC-003`. Files go to a temporary folder and are deleted afterward.

```powershell
$env:TRAFFIC_SECOND_CAMERA = "<camera code>"
npm run test:studio -- --live-capture
```

Not yet verified: recording two real cameras at once, recording on macOS or Linux, and any accuracy of the counting model.

## Troubleshooting

**Nothing appears, or the log shows `Unable to move the cache: Access is denied`.** Another copy of the app is probably still running in the background. Close it and start again.

```powershell
taskkill /F /IM electron.exe
```

The cache lines on their own are harmless. A second launch now brings the first window forward instead of starting a copy.

**`Cannot read properties of undefined (reading 'whenReady')` when you run Electron yourself.** Your shell sets `ELECTRON_RUN_AS_NODE`. Clear it, or start through `npm run studio`, which clears it for you.

**The buttons stay grey after a click.** The panel is waiting for a new, moving picture from that camera. Wait a few seconds. If the status says the camera may be offline, pick another camera or click **โหลดเว็บใหม่**.

**A map pin shows only "MAINTENANCE".** The camera is in maintenance. It has no video, so there is nothing to record.

**A click on a camera row does nothing right after the site loads.** The site had not finished starting. Click again.

**The camera list is empty.** The site could not load. Check your network and click **โหลดเว็บใหม่**.

## Project layout

```text
desktop/
  studio.cjs            Capture Studio main process: site view, panel sync, recorders
  studio/               Studio panel (index.html, studio.js, studio.css, preload.cjs)
  capture.cjs           In-page capture code, file saving, metadata
  studio-library.cjs    Reads the recordings library and clip marks
  viewer.cjs            Helpers shared with the single-camera viewer
  main.cjs              Single-camera viewer
  demo.cjs, demo/       Simulated cameras (SIM-001, SIM-002) served on localhost
  launch.cjs            Starts Electron entries and clears ELECTRON_RUN_AS_NODE
  *.test.cjs            Node unit tests
  studio-smoke.cjs      Studio end-to-end test (npm run test:studio)
  smoke.cjs             Capture test on the simulated camera (npm run test:desktop)
  docs-screenshots.cjs  Rebuilds docs/images (npm run docs:screenshots)
traffic_pipeline.py     Vehicle detection, tracking, line counting
web_app.py              Local web page for the pipeline
templates/, static/     Web page assets
redact.py               Blur tool
make_demo.py            Synthetic test clip generator
test_*.py, test_camera_handoff.cjs   Python and Node tests
docs/images/            README screenshots
Open Traffic Lab.cmd    Double-click launcher for Windows
```

Regenerate the file list with `git ls-files` after you commit.

## Responsible use

- Record only cameras and time windows that the camera operator has allowed. A camera on the list is not a permission.
- Recordings can show faces and licence plates. They are **not** blurred or uploaded. Keep them private, limit who can read them, and delete them when the permission ends. In many places, including Thailand, personal data law applies to such footage.
- Traffic Lab only reads video that your own browser session already plays. It does not bypass logins, rate limits, or access controls. If the site asks you to verify yourself, do so in the window as usual.
- Four parallel streams load the city's service. Record only what you need.
- Traffic Lab is an independent tool. It is not made, endorsed, or supported by the City of Pattaya.

## License

Traffic Lab is released under the [MIT License](LICENSE). The OpenCV Zoo YOLOX model has its own license, Apache 2.0. The sample clip is CC BY 3.0.
