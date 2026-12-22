// Made-up data shaped like the real thing: a tour near Praz de Lys and a bulletin.
export const gpx = ({ name, sport = 'ski', group = '', desc = '', pts }) => `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Chamo" xmlns="http://www.topografix.com/GPX/1/1" xmlns:st="https://benkmz-4.github.io/slope-tracks">
<metadata><name>${name}</name>${desc ? `<desc>${desc}</desc>` : ''}<extensions><st:group>${group}</st:group><st:sport>${sport}</st:sport></extensions></metadata>
<trk><name>${name}</name><trkseg>
${pts.map(p => `<trkpt lat="${p[0].toFixed(6)}" lon="${p[1].toFixed(6)}"><ele>${p[2].toFixed(1)}</ele></trkpt>`).join('\n')}
</trkseg></trk></gpx>`;
/** straight north, 20 m between points, climbing at a constant grade */
export const climb = (n, from, rise, lat = 46.14, lon = 6.55) => Array.from({ length: n }, (_, i) => [lat + i * 20 / 111195, lon, from + i * rise]);

export const massifs = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { code: 1, title: 'Chablais' }, geometry: { type: 'Polygon', coordinates: [[[6, 46], [7, 46], [7, 46.5], [6, 46.5], [6, 46]]] } }] };
export const bra = day => `<?xml version="1.0" encoding="UTF-8"?>
<!-- test --><BULLETINS_NEIGE_AVALANCHE ID="1" MASSIF="CHABLAIS" DATEBULLETIN="${day}T06:00:00" DATEVALIDITE="${day}T18:00:00">
<CARTOUCHERISQUE><RISQUE RISQUE1="2" EVOLURISQUE1="" LOC1="&lt;1800" ALTITUDE="1800" RISQUE2="3" EVOLURISQUE2="" LOC2="&gt;1800" RISQUEMAXI="3" COMMENTAIRE="Risque marqu&#233; au-dessus de 1800 m." RISQUEMAXIJ2="3" DATE_RISQUE_J2="2099-01-01T00:00:00"/>
<PENTE NE="true" E="false" SE="false" S="false" SW="false" W="false" NW="true" N="true" COMMENTAIRE="Versants froids"/><RESUME><![CDATA[Plaques à vent < récentes >]]></RESUME></CARTOUCHERISQUE>
<STABILITE><TITRE>Prudence</TITRE><TEXTESANSTITRE>Déclenchements provoqués : * Plaques friables vers 1800/2200 m.
* Plaques de fond possibles sous 1900 m.</TEXTESANSTITRE></STABILITE><QUALITE><TEXTE>Poudreuse tassée</TEXTE></QUALITE>
<ENNEIGEMENT DATE="${day}T00:00:00" LimiteSud="1300" LimiteNord="1000"><NIVEAU ALTI="1500" N="60" S="30"/></ENNEIGEMENT>
<NEIGEFRAICHE ALTITUDESS="1800"><NEIGE24H DATE="${day}T00:00:00" SS24Min="5" SS24Max="10"/></NEIGEFRAICHE></BULLETINS_NEIGE_AVALANCHE>`;
