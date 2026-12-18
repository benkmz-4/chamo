"""Rebuild index.html from src/index.src.html by inlining Leaflet 1.9.4 (so the app works fully offline).
Usage: npm pack leaflet@1.9.4 && tar xzf leaflet-1.9.4.tgz && python3 build.py package/dist
Then bump V in sw.js so installed copies pick up the new version."""
import sys, pathlib
d = pathlib.Path(sys.argv[1])
s = pathlib.Path('src/index.src.html').read_text()
s = s.replace('/*LEAFLET_CSS*/', (d/'leaflet.css').read_text(), 1).replace('/*LEAFLET_JS*/', (d/'leaflet.js').read_text(), 1)
pathlib.Path('index.html').write_text(s)
