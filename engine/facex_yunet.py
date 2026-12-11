"""Median face-centre x (0..1) for a time range, with OpenCV's YuNet detector at full resolution.

    python facex_yunet.py video start end [step]   ->  {"x": 0.41, "n": 9}

Why: facex.py uses Haar cascades on a half-size frame, which misses small faces (stage talks,
full-body wide shots) and can lock onto text on an LED wall. YuNet finds faces down to ~20 px. When several
faces are in a frame (host + guest, audience), the largest confident one wins, which is the speaker in a
single-speaker shot. Prints x = null when nothing is found, so the caller keeps its old value.
"""
import json
import os
import statistics
import sys

import cv2

MODEL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "models", "face_detection_yunet_2023mar.onnx")
v, a, b = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
step = float(sys.argv[4]) if len(sys.argv) > 4 else 0.5
cap = cv2.VideoCapture(v)
W, H = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
det = cv2.FaceDetectorYN.create(MODEL, "", (W, H), score_threshold=0.75, nms_threshold=0.3, top_k=50)
xs, t = [], a
while t < b:
    cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
    ok, f = cap.read()
    t += step
    if not ok:
        continue
    _, faces = det.detect(f)
    if faces is None or len(faces) == 0:
        continue
    best = max(faces, key=lambda r: r[2] * r[3] * r[14])
    xs.append(float((best[0] + best[2] / 2) / W))
print(json.dumps({"x": round(statistics.median(xs), 3) if xs else None, "n": len(xs)}))
