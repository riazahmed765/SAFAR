import { Camera, GeoJSONSource, Layer, Map } from '@maplibre/maplibre-react-native';
import type { CameraRef } from '@maplibre/maplibre-react-native';
import type { Feature, FeatureCollection, Geometry, LineString, Point } from 'geojson';
import React, { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { INITIAL_MAP_CENTER } from '../lib/map-style';

export type MapPoint = {
  longitude: number;
  latitude: number;
  kind: 'pickup' | 'destination' | 'driver';
};

type Props = {
  center?: [number, number];
  points?: MapPoint[];
  routeCoordinates?: [number, number][] | null;
  onMapPress?: (coordinate: [number, number]) => void;
};

export default function SafarMap({ center = INITIAL_MAP_CENTER, points = [], routeCoordinates, onMapPress }: Props) {
  const {height} = useWindowDimensions();
  const camera = useRef<CameraRef>(null);
  const pointData = useMemo<FeatureCollection<Point, { kind: MapPoint['kind'] }>>(() => ({
    type: 'FeatureCollection',
    features: points.map((point): Feature<Point, { kind: MapPoint['kind'] }> => ({
      type: 'Feature',
      properties: { kind: point.kind },
      geometry: { type: 'Point', coordinates: [point.longitude, point.latitude] },
    })),
  }), [points]);

  const routeData = useMemo<FeatureCollection<LineString>>(() => ({
    type: 'FeatureCollection',
    features: routeCoordinates?.length
      ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: routeCoordinates } }]
      : [],
  }), [routeCoordinates]);

  useEffect(() => {
    if (!routeCoordinates?.length) return;
    const longitudes = routeCoordinates.map(([longitude]) => longitude);
    const latitudes = routeCoordinates.map(([, latitude]) => latitude);
    camera.current?.fitBounds([
      Math.min(...longitudes),
      Math.min(...latitudes),
      Math.max(...longitudes),
      Math.max(...latitudes),
    ], { padding: { top: 24, right: 24, bottom: 24, left: 24 }, duration: 500 });
  }, [routeCoordinates]);

  return (
    <View style={[styles.frame,{height:Math.max(300,Math.min(460,height*0.48))}]}>
      <Map
        mapStyle="https://tiles.openfreemap.org/styles/liberty"
        attribution
        logo
        compass
        style={StyleSheet.absoluteFill}
        onPress={(event) => {
          const [longitude, latitude] = event.nativeEvent.lngLat;
          onMapPress?.([longitude, latitude]);
        }}
      >
        <Camera ref={camera} key={`${center[0]}-${center[1]}`} initialViewState={{ center, zoom: 13 }} />
        <GeoJSONSource id="safar-route" data={routeData as FeatureCollection<Geometry>}>
          <Layer
            id="safar-route-line"
            type="line"
            layout={{ 'line-cap': 'round', 'line-join': 'round' }}
            paint={{ 'line-color': '#147858', 'line-width': 5, 'line-opacity': 0.9 }}
          />
        </GeoJSONSource>
        <GeoJSONSource id="safar-points" data={pointData as FeatureCollection<Geometry>}>
          <Layer
            id="safar-points-circles"
            type="circle"
            paint={{
              'circle-color': ['match', ['get', 'kind'], 'pickup', '#147858', 'destination', '#EB9F4D', '#3878C4'],
              'circle-radius': ['match', ['get', 'kind'], 'driver', 7, 10],
              'circle-stroke-color': '#FFFFFF',
              'circle-stroke-width': 2,
            }}
          />
        </GeoJSONSource>
      </Map>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { height: 292, overflow: 'hidden', borderRadius: 26, backgroundColor: '#E5E9DF' },
});
