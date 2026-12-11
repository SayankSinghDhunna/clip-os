"""Per-shot face x for a clip. Usage: shots.py video start end "cut1 cut2 ..." (cuts relative to start)
Drops shots shorter than 0.6s by merging into the previous one. Prints JSON [[in,out,x], ...] in source seconds."""
import sys, json, subprocess
v, a, b = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
cuts = [float(c) for c in sys.argv[4].split()] if len(sys.argv) > 4 and sys.argv[4].strip() else []
pts = [0.0] + [c for c in cuts if 0 < c < b - a] + [b - a]
shots = []
for s, e in zip(pts, pts[1:]):
    if shots and e - s < 0.6: shots[-1][1] = e; continue
    shots.append([s, e])
out = []
for s, e in shots:
    r = subprocess.run([sys.executable, __file__.replace("shots.py", "facex.py"), v, str(a + s), str(a + e), "0.5"], capture_output=True, text=True)
    x = json.loads(r.stdout)["x"]
    out.append([round(a + s, 3), round(a + e, 3), x])
# fill missing x from neighbours
for i, o in enumerate(out):
    if o[2] is None: o[2] = (out[i - 1][2] if i and out[i - 1][2] else 0.5)
print(json.dumps(out))
