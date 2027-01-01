import { Map as GL, Marker, addProtocol, setWorkerUrl } from './vendor/maplibre-gl.mjs';
import { Protocol, PMTiles } from './vendor/pmtiles.mjs';
setWorkerUrl(new URL('./vendor/maplibre-gl-worker.mjs', import.meta.url).href);
const protocol = new Protocol(); addProtocol('pmtiles', protocol.tile);
class Saved { constructor(key, buf) { this.key = key; this.buf = buf; } getKey() { return this.key; } async getBytes(o, n) { return { data: this.buf.slice(o, o + n) }; } }
const C = { paved: '#00708F', gravel: '#CF8420', rough: '#7A3A1E' };
const font = ['Overpass Bold'], halo = { 'text-color': '#434D52', 'text-halo-color': '#FFFFFF', 'text-halo-width': 2.2 };
const w = (...z) => ['interpolate', ['exponential', 1.5], ['zoom'], ...z], fc = f => ({ type: 'FeatureCollection', features: f });
const line = (c, kind) => ({ type: 'Feature', properties: { kind }, geometry: { type: 'LineString', coordinates: c } });
const big = ['match', ['get', 'kind'], ['highway', 'major_road'], true, false], seen = ['!', ['match', ['get', 'kind'], ['path', 'rail', 'ferry', 'aeroway', 'other'], true, false]];
function style(key) {
  const t = { source: 'base' }, round = { 'line-cap': 'round', 'line-join': 'round' };
  const src = {}; for (const s of ['done', 'route', 'track', 'back', 'gates', 'pins']) src[s] = { type: 'geojson', data: fc([]) };
  return { version: 8, 'font-faces': { 'Overpass Bold': new URL('./vendor/overpass-latin-700-normal.woff2', import.meta.url).href },
    sources: { ...(key ? { base: { type: 'vector', url: `pmtiles://${key}` } } : {}), ...src },
    layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#ECEFEA' } },
      ...(key ? [
        { id: 'woods', type: 'fill', ...t, 'source-layer': 'landuse', filter: ['match', ['get', 'kind'], ['forest', 'wood', 'nature_reserve', 'park', 'protected_area'], true, false], paint: { 'fill-color': '#DCE4D8' } },
        { id: 'water', type: 'fill', ...t, 'source-layer': 'water', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#C5D8DD' } },
        { id: 'creek', type: 'line', ...t, 'source-layer': 'water', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#C5D8DD', 'line-width': 1.5 } },
        { id: 'rail', type: 'line', ...t, 'source-layer': 'roads', filter: ['==', ['get', 'kind'], 'rail'], paint: { 'line-color': '#B9BFB8', 'line-width': 1.5, 'line-dasharray': [4, 3] } },
        { id: 'road-edge', type: 'line', ...t, 'source-layer': 'roads', filter: seen, layout: round, paint: { 'line-color': '#BBC1B9', 'line-width': w(10, ['case', big, 2.5, 0.8], 14, ['case', big, 12, 8], 17, ['case', big, 22, 17]) } },
        { id: 'road', type: 'line', ...t, 'source-layer': 'roads', filter: seen, layout: round, paint: { 'line-color': '#FFFFFF', 'line-width': w(10, ['case', big, 1.5, 0], 14, ['case', big, 9, 5.5], 17, ['case', big, 18, 13]) } },
      ] : []),
      { id: 'done', type: 'line', source: 'done', layout: round, paint: { 'line-color': '#A9B2B2', 'line-width': w(10, 3, 14, 8, 17, 12) } },
      { id: 'route-edge', type: 'line', source: 'route', layout: round, paint: { 'line-color': '#FFFFFF', 'line-width': w(10, 6, 14, 17, 17, 25) } },
      { id: 'route', type: 'line', source: 'route', layout: round, paint: { 'line-color': ['match', ['get', 'kind'], 'gravel', C.gravel, 'rough', C.rough, C.paved], 'line-width': w(10, 3.5, 14, 11, 17, 17) } },
      { id: 'track', type: 'line', source: 'track', layout: round, paint: { 'line-color': '#6A3F5E', 'line-width': w(10, 3, 14, 6, 17, 9) } },
      { id: 'back', type: 'line', source: 'back', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#BF3B24', 'line-width': 6, 'line-dasharray': [0.2, 2.2] } },
      { id: 'gates', type: 'circle', source: 'gates', minzoom: 13, paint: { 'circle-radius': 5, 'circle-color': '#FFFFFF', 'circle-stroke-color': '#2B3236', 'circle-stroke-width': 2.5 } },
      { id: 'pins', type: 'circle', source: 'pins', paint: { 'circle-radius': 8, 'circle-color': '#6A3F5E', 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 3 } },
      ...(key ? [
        { id: 'road-name', type: 'symbol', ...t, 'source-layer': 'roads', minzoom: 12, filter: seen, layout: { 'symbol-placement': 'line', 'symbol-spacing': 260, 'text-field': ['get', 'name'], 'text-font': font, 'text-letter-spacing': -0.02, 'text-size': w(12, 12, 15, 16.5), 'text-offset': [0, -1.05], 'text-max-angle': 35, 'text-padding': 6 }, paint: halo },
        { id: 'town', type: 'symbol', ...t, 'source-layer': 'places', filter: ['==', ['get', 'kind'], 'locality'], layout: { 'text-field': ['get', 'name'], 'text-font': font, 'text-letter-spacing': -0.02, 'text-size': w(9, 13, 14, 20) }, paint: { ...halo, 'text-color': '#2B3236' } },
      ] : [])] };
}
export class RideMap {
  constructor(el, mapKey, mapData, center) {
    if (mapData) protocol.add(new PMTiles(new Saved(mapKey, mapData)));
    this.follow = true; this.errors = [];
    this.gl = new GL({ container: el, style: style(mapData ? mapKey : null), center, zoom: 14.5, minZoom: 8, maxZoom: 17, attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false, fadeDuration: 0 });
    this.gl.on('error', e => this.errors.push(String(e.error?.message || e)));
    this.ready = new Promise(ok => this.gl.once('load', ok));
    const me = document.createElement('div'); me.id = 'me'; me.innerHTML = '<svg width="36" height="40" viewBox="0 0 36 40" aria-hidden="true"><path d="M18 1 35 39 18 30 1 39Z" fill="#2B3236"/></svg>';
    this.me = new Marker({ element: me, rotationAlignment: 'map' });
    this.gl.on('dragstart', () => this.free()); this.gl.on('zoomstart', e => e.originalEvent && this.free());
  }
  free() { if (!this.follow) return; this.follow = false; this.onfree?.(true); }
  recenter() { this.follow = true; this.onfree?.(false); if (this.last) this.move(...this.last, 400); }
  move(p, heading, speed, ms = 1000) {
    this.last = [p, heading, speed]; this.me.setLngLat(p).setRotation(heading); if (!this.shown) { this.me.addTo(this.gl); this.shown = true; }
    if (!this.follow) return;
    const z = speed > 18 ? 14.3 : speed > 11 ? 14.8 : 15.3, h = this.gl.getContainer().clientHeight;
    this.gl.easeTo({ center: p, bearing: heading, zoom: this.zoomed ?? z, duration: ms, easing: x => x, padding: { top: Math.round(h * .4), bottom: this.bottom || 250, left: 0, right: 0 } });
  }
  data(name, features) { this.gl.getSource(name)?.setData(fc(features)); }
  route(g, along) {
    const part = (a, b) => [g.at(a), ...g.ride.line.filter((_, i) => g.M[i] > a && g.M[i] < b), g.at(b)];
    this.data('done', along > 5 ? [line(part(0, along))] : []);
    this.data('route', g.ride.surfaces.filter(s => s[1] > along && s[0] < g.total).map(s => line(part(Math.max(along, s[0]), Math.min(g.total, s[1])), s[2])));
  }
  track(segs) { this.data('track', segs.filter(s => s.length > 1).map(s => line(s))); }
  back(a, b) { this.data('back', a ? [line([a, b])] : []); }
  points(name, list) { this.data(name, list.map(p => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: p } }))); }
  whole(g) { this.free(); this.gl.stop(); this.gl.setPadding({ top: 0, bottom: 0, left: 0, right: 0 }); const x = g.ride.line.map(p => p[0]), y = g.ride.line.map(p => p[1]); this.gl.fitBounds([[Math.min(...x), Math.min(...y)], [Math.max(...x), Math.max(...y)]], { bearing: 0, padding: { top: 190, bottom: (this.bottom || 250) + 30, left: 30, right: 30 }, duration: 500 }); }
  remove() { this.gl.remove(); }
}
