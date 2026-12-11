"""Median face-center x (0..1) for a time range of a video. Usage: facex.py video start end [step]"""
import sys, json, cv2, statistics
v, a, b = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
step = float(sys.argv[4]) if len(sys.argv) > 4 else 0.5
casc = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
prof = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_profileface.xml")
cap = cv2.VideoCapture(v); W = cap.get(cv2.CAP_PROP_FRAME_WIDTH)
xs = []; t = a
while t < b:
    cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000); ok, f = cap.read(); t += step
    if not ok: continue
    g = cv2.cvtColor(cv2.resize(f, None, fx=0.5, fy=0.5), cv2.COLOR_BGR2GRAY)
    faces = list(casc.detectMultiScale(g, 1.1, 6, minSize=(40, 40)))
    if not faces: faces = list(prof.detectMultiScale(g, 1.1, 6, minSize=(40, 40)))
    if faces:
        x, y, w, h = max(faces, key=lambda r: r[2] * r[3])
        xs.append((x + w / 2) * 2 / W)
print(json.dumps({"x": round(statistics.median(xs), 3) if xs else None, "n": len(xs)}))
