"""Rebuild index.html and view.html from src/*.src.html by inlining Leaflet 1.9.4 (so the app works fully offline).
Usage: npm pack leaflet@1.9.4 && tar xzf leaflet-1.9.4.tgz && python3 build.py package/dist
Then bump V in sw.js so installed copies pick up the new version."""
import sys, pathlib
d = pathlib.Path(sys.argv[1])
css, js = (d/'leaflet.css').read_text(), (d/'leaflet.js').read_text()
for name in ('index', 'view'):
    s = pathlib.Path(f'src/{name}.src.html').read_text()
    s = s.replace('/*LEAFLET_CSS*/', css, 1).replace('/*LEAFLET_JS*/', js, 1)
    # leaflet-rotate 0.6.2 (GPL-3.0, source + licence in vendor/leaflet-rotate/): map rotation
    s = s.replace('/*ROTATE_JS*/', pathlib.Path('vendor/leaflet-rotate/leaflet-rotate.js').read_text(), 1)
    pathlib.Path(f'{name}.html').write_text(s)
