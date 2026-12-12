import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { INITIAL_MAP_CENTER } from '../lib/map-style';
import type { MapPoint } from './SafarMap.native';

type Props = {
  center?: [number, number];
  points?: MapPoint[];
  routeCoordinates?: [number, number][] | null;
  onMapPress?: (coordinate: [number, number]) => void;
};

const MAP_DOCUMENT = `<!doctype html>
<html><head><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
<link rel="stylesheet" href="https://unpkg.com/maplibre-gl@6.19.0/dist/maplibre-gl.css" />
<style>html,body{height:100%;width:100%;margin:0;padding:0;overflow:hidden}body{display:flex;flex-direction:column}#map{width:100%;flex:1;min-height:0}#map-credits{flex:none;background:#f8faf5;border-top:1px solid #dce5d7;padding:3px 8px;line-height:15px}#map-credits .maplibregl-ctrl-attrib{float:none;margin:0;padding:0;background:transparent;font:10px/15px Arial;white-space:normal}#map-credits a{color:#496449}</style></head>
<body><div id="map"></div><footer id="map-credits" aria-label="Map data credits"></footer><script type="module">
import * as maplibregl from 'https://unpkg.com/maplibre-gl@6.19.0/dist/maplibre-gl.mjs';
const map = new maplibregl.Map({container:'map',style:'https://tiles.openfreemap.org/styles/liberty',center:[73.0479,33.6844],zoom:13,attributionControl:false});
// Scrolling over the iframe should move the ride page, not trap the mouse wheel.
map.scrollZoom.disable();
map.addControl(new maplibregl.NavigationControl({showCompass:true}),'top-right');
window.addEventListener('wheel',(event)=>{
  if(event.ctrlKey||event.metaKey) return;
  event.preventDefault();
  window.parent.postMessage({type:'safar-map-scroll',deltaY:event.deltaY,deltaMode:event.deltaMode},'*');
},{passive:false,capture:true});
// Keep the provider/data credits visible below the map, outside its controls.
const credits = new maplibregl.AttributionControl({compact:false});
document.getElementById('map-credits').appendChild(credits.onAdd(map));
map.on('remove',()=>credits.onRemove());
const empty={type:'FeatureCollection',features:[]};
let latest=null;
let lastRoute='';
function applyData(data){
  latest=data;
  if(!map.getSource('safar-points') || !map.getSource('safar-route')) return;
  map.getSource('safar-points').setData(data.points||empty);
  map.getSource('safar-route').setData(data.route||empty);
  const routeKey=JSON.stringify(data.route||empty);
  if(routeKey!==lastRoute){
    lastRoute=routeKey;
    const coordinates=data.route?.features?.[0]?.geometry?.coordinates;
    if(Array.isArray(coordinates)&&coordinates.length>1){
      const bounds=coordinates.reduce((box,point)=>box.extend(point),new maplibregl.LngLatBounds(coordinates[0],coordinates[0]));
      map.fitBounds(bounds,{padding:30,maxZoom:14,duration:500});
    }
  }
  if(!data.route?.features?.[0]?.geometry?.coordinates?.length&&Array.isArray(data.center)&&data.center.length===2){
    const current=map.getCenter();
    if(Math.abs(current.lng-data.center[0])+Math.abs(current.lat-data.center[1])>0.003) map.easeTo({center:data.center,zoom:14,duration:500});
  }
}
map.on('load',()=>{
  map.addSource('safar-route',{type:'geojson',data:empty});
  map.addLayer({id:'safar-route-line',type:'line',source:'safar-route',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#147858','line-width':5,'line-opacity':0.9}});
  map.addSource('safar-points',{type:'geojson',data:empty});
  map.addLayer({id:'safar-points',type:'circle',source:'safar-points',paint:{
    'circle-color':['match',['get','kind'],'pickup','#147858','destination','#EB9F4D','#3878C4'],
    'circle-radius':['match',['get','kind'],'driver',7,10],
    'circle-stroke-color':'#fff','circle-stroke-width':2
  }});
  if(latest) applyData(latest);
});
window.addEventListener('message',(event)=>{if(event.data&&event.data.type==='safar-map-data')applyData(event.data);});
map.on('click',(event)=>{window.parent.postMessage({type:'safar-map-click',coordinate:[event.lngLat.lng,event.lngLat.lat]},'*');});
</script></body></html>`;

function pointCollection(points: MapPoint[]) {
  return {
    type: 'FeatureCollection' as const,
    features: points.map((point) => ({
      type: 'Feature' as const,
      properties: { kind: point.kind },
      geometry: { type: 'Point' as const, coordinates: [point.longitude, point.latitude] },
    })),
  };
}

function routeCollection(coordinates?: [number, number][] | null) {
  return {
    type: 'FeatureCollection' as const,
    features: coordinates?.length ? [{
      type: 'Feature' as const,
      properties: {},
      geometry: { type: 'LineString' as const, coordinates },
    }] : [],
  };
}

export default function SafarMap({ center = INITIAL_MAP_CENTER, points = [], routeCoordinates, onMapPress }: Props) {
  const {height} = useWindowDimensions();
  const frame = useRef<HTMLIFrameElement>(null);
  const [frameReady, setFrameReady] = useState(false);
  const pointData = useMemo(() => pointCollection(points), [points]);
  const routeData = useMemo(() => routeCollection(routeCoordinates), [routeCoordinates]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const message = event.data as { type?: string; coordinate?: [number, number];deltaY?:number;deltaMode?:number };
      if(message.type==='safar-map-scroll'&&typeof message.deltaY==='number'&&Number.isFinite(message.deltaY)){
        let parent=frame.current?.parentElement;
        while(parent){
          const overflow=window.getComputedStyle(parent).overflowY;
          if((overflow==='auto'||overflow==='scroll')&&parent.scrollHeight>parent.clientHeight){
            const scale=message.deltaMode===1?16:message.deltaMode===2?parent.clientHeight:1;
            parent.scrollBy({top:Math.max(-600,Math.min(600,message.deltaY*scale)),behavior:'auto'});
            break;
          }
          parent=parent.parentElement;
        }
      }
      if (message.type === 'safar-map-click' && message.coordinate?.length === 2) onMapPress?.(message.coordinate);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onMapPress]);

  useEffect(() => {
    if (!frameReady) return;
    frame.current?.contentWindow?.postMessage({
      type: 'safar-map-data',
      center,
      points: pointData,
      route: routeData,
    }, '*');
  }, [frameReady, center, pointData, routeData]);

  return (
    <View style={[styles.frame,{height:Math.max(300,Math.min(460,height*0.48))}]}>
      {React.createElement('iframe', {
        ref: frame,
        title: 'SAFAR live drivers and trip route map',
        srcDoc: MAP_DOCUMENT,
        loading: 'eager',
        allowFullScreen: true,
        onLoad: () => setFrameReady(true),
        style: { width: '100%', height: '100%', border: 0, display: 'block' },
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { height: 292, width: '100%', overflow: 'hidden', borderRadius: 26, backgroundColor: '#E8ECE4' },
});
