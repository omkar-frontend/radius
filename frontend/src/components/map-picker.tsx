import * as React from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Accent } from '@/lib/types';

/** Where the map opens when we know nothing at all yet. */
const FALLBACK: L.LatLngTuple = [18.5204, 73.8567];

/**
 * Leaflet paints the circle by setting SVG presentation attributes, and those
 * do not reliably resolve `var(--sage)`. So the accent is resolved to a real
 * colour string first. The div marker is plain HTML, where the var is fine.
 */
function resolveAccent(accent: Accent, el: HTMLElement | null): string {
  if (!el) return '#e8a87c';
  const value = getComputedStyle(el).getPropertyValue(`--${accent}`).trim();
  return value || '#e8a87c';
}

function pinIcon(accent: Accent) {
  return L.divIcon({
    className: 'gt-pin',
    html: `<span style="background: var(--${accent})"></span>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
}

export function MapPicker({
  latitude, longitude, radius, accent, fallback, onPick, className,
}: {
  /** null while the coordinate fields are empty or half-typed. */
  latitude: number | null;
  longitude: number | null;
  radius: number;
  accent: Accent;
  /** Where to look while nothing is pinned yet — usually the device's fix. */
  fallback?: { latitude: number; longitude: number } | null;
  onPick: (latitude: number, longitude: number) => void;
  className?: string;
}) {
  const hostRef = React.useRef<HTMLDivElement>(null);
  const mapRef = React.useRef<L.Map | null>(null);
  const markerRef = React.useRef<L.Marker | null>(null);
  const circleRef = React.useRef<L.Circle | null>(null);

  // Read through a ref so the map is built once and never rebound to a stale
  // closure. The map lives outside React's render cycle.
  const onPickRef = React.useRef(onPick);
  onPickRef.current = onPick;
  const radiusRef = React.useRef(radius);
  radiusRef.current = radius;
  const accentRef = React.useRef(accent);
  accentRef.current = accent;

  React.useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const hasPoint = latitude != null && longitude != null;
    const start: L.LatLngTuple = hasPoint
      ? [latitude, longitude]
      : fallback ? [fallback.latitude, fallback.longitude] : FALLBACK;
    const map = L.map(host, {
      center: start,
      zoom: hasPoint ? 18 : fallback ? 16 : 12,
      // The dialog scrolls; a wheel that zoomed the map instead of the form
      // would trap the page. Buttons, double-click and pinch still zoom.
      scrollWheelZoom: false,
      attributionControl: true,
    });
    mapRef.current = map;

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);

    map.on('click', (e: L.LeafletMouseEvent) => {
      onPickRef.current(e.latlng.lat, e.latlng.lng);
    });

    // The dialog animates open at zero width, so Leaflet's first size read is
    // wrong and half the tiles never load. Watch the box instead of guessing
    // at a timeout.
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(host);

    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      circleRef.current = null;
    };
    // Built once on mount; every later change flows through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Coordinates -> map. The fields are the single source of truth, whether the
     number was typed, picked here, or taken from the device. */
  React.useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (latitude == null || longitude == null) {
      markerRef.current?.remove();
      circleRef.current?.remove();
      markerRef.current = null;
      circleRef.current = null;
      return;
    }

    const pos = L.latLng(latitude, longitude);

    if (!markerRef.current) {
      const marker = L.marker(pos, {
        draggable: true,
        icon: pinIcon(accentRef.current),
        keyboard: true,
        title: 'Drag me',
      }).addTo(map);

      marker.on('drag', () => circleRef.current?.setLatLng(marker.getLatLng()));
      marker.on('dragend', () => {
        const p = marker.getLatLng();
        onPickRef.current(p.lat, p.lng);
      });

      circleRef.current = L.circle(pos, {
        radius: radiusRef.current,
        color: resolveAccent(accentRef.current, hostRef.current),
        weight: 2,
        fillOpacity: 0.15,
        interactive: false,
      }).addTo(map);

      markerRef.current = marker;
      map.setView(pos, Math.max(map.getZoom(), 17));
      return;
    }

    // The circle is re-centred unconditionally: a drag that reports only its
    // end point (a synthetic drag, or a very fast one) fires no `drag` event,
    // and the fence would be left behind at the old spot.
    circleRef.current?.setLatLng(pos);

    // The marker, though, must ignore the echo of a drag it just reported, so
    // the map never fights the user's hand. ~1 cm is far below any real edit.
    if (markerRef.current.getLatLng().distanceTo(pos) < 0.01) return;

    markerRef.current.setLatLng(pos);
    if (!map.getBounds().contains(pos)) map.setView(pos, Math.max(map.getZoom(), 17));
  }, [latitude, longitude]);

  /* The device fix usually lands a second or two after the dialog opens. If
     nothing is pinned yet, drift over to it rather than stranding the user on
     a default city. */
  React.useEffect(() => {
    const map = mapRef.current;
    if (!map || !fallback || markerRef.current) return;
    map.setView([fallback.latitude, fallback.longitude], Math.max(map.getZoom(), 16));
    // Only the arrival of a fix should move an unpinned map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fallback?.latitude, fallback?.longitude]);

  React.useEffect(() => { circleRef.current?.setRadius(radius); }, [radius]);

  React.useEffect(() => {
    markerRef.current?.setIcon(pinIcon(accent));
    circleRef.current?.setStyle({ color: resolveAccent(accent, hostRef.current) });
  }, [accent]);

  return <div ref={hostRef} className={className} role="application" aria-label="Pick the place on a map" />;
}
