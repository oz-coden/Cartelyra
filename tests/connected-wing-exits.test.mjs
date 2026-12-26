import {segmentIsWalkable} from '../.checks/data/geometry.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parseHTML} from 'linkedom';
import {readData} from '../scripts/read-data.mjs';
import {compileCampus} from '../.checks/data/compile.js';
import {validateSources} from '../.checks/data/validate.js';
import {RoutePlanner} from '../.checks/pathfinding/RoutePlanner.js';
import {FloorMap} from '../.checks/ui/FloorMap.js';
import {LocationState} from '../.checks/ui/LocationState.js';
import {buildingCatalog,placeIndex,searchPlaces} from '../.checks/data/places.js';
import {auditGeometry} from '../.checks/data/audit.js';
const source=await readData(),compile=s=>compileCampus(s.manifest,s.buildings,s.floors),data=compile(source);
const finder=new RoutePlanner(data),out=id=>`campus/outdoor/${id}`;
// Isolate the four wings' own exit constraints from the separate Building 1 EV detour.
const directData=structuredClone(data);
directData.navigation.edges=directData.navigation.edges.filter(e=>!(e.type==='bridge'&&[e.from,e.to].includes('b1/f3/port-eight')));
const directFinder=new RoutePlanner(directData);
const validate=s=>validateSources(s.manifest,s.buildings,s.floors,s.sources,s.overview);

test('the missing 2F 7/8 connection is an outdoor stair rather than an implicit roofed bridge',async()=>{
  assert.deepEqual(validate(source),[]);
  assert.ok(!source.manifest.connections.some(e=>e.from==='b7/f2/port-eight'||e.to==='b7/f2/port-eight'));
  for(const [a,b] of [['b7/f2/room-21','b8/f2/room-20'],['b8/f2/room-20','b7/f2/room-21']]){
    const r=finder.findPath(a,b);assert.ok(r);assert.ok(r.steps.some(s=>s.edgeType==='stairs'));
    assert.equal(r.floorChanges,0);assert.equal(finder.findPath(a,b,'accessible'),null);
  }
  const {document,window}=parseHTML(await readFile(new URL('../index.html',import.meta.url),'utf8'));globalThis.document=document;globalThis.window=window;
  const state=new LocationState(buildingCatalog(data,source.overview),data.viewGroups);state.selectBuilding('b7');
  const map=new FloorMap(document.getElementById('map-canvas'),data,source.overview);
  for(const level of ['f2','f3']){
    state.selectGroupLevel(level);map.setLocation(state.building,state.floor,state.scope);
    if(level==='f2'){const entry=document.querySelector('[data-place="b8/f2/feature/entrance-map-hall"]');assert.equal(entry.querySelector('text').textContent,'出入口');assert.match(entry.querySelector('title').textContent,/マップホール/);}
    assert.equal(document.querySelectorAll('.map-passage[data-edge-type="bridge"]').length,level==='f2'?0:1);
  }
});

test('both lower floors use the same unnumbered intermediate landing with opposite stair directions',()=>{
  const landing=out('b8-south-landing');
  assert.ok(data.buildings.flatMap(b=>b.floors).every(f=>Number.isInteger(f.level)&&!f.id.includes('1.5')));
  assert.equal(data.navigation.nodes.find(n=>n.id===landing).floor,undefined);
  const approaches=[['b8/f1/stairs-west-exit',/上って/,/下りて/],['b8/f2/stairs-south',/下りて/,/上って/]];
  for(const [inside,goingOut,goingIn] of approaches){
    const r=finder.findPath(inside,landing),back=finder.findPath(landing,inside);
    assert.deepEqual(r.pathNodes.map(n=>n.id),[inside,inside.replace(/[^/]+$/,'entrance-south-landing'),landing]);
    assert.equal(r.floorChanges,0);assert.deepEqual(r.verticalMovements,{stairs:1,ramps:0,elevators:0,unmeasured:1});
    assert.match(r.steps.find(s=>s.edgeType==='stairs').instruction,goingOut);assert.match(back.steps.find(s=>s.edgeType==='stairs').instruction,goingIn);
    assert.equal(directFinder.findPath(inside,landing,'accessible'),null);
    const closed=structuredClone(data);closed.navigation.edges.find(e=>e.to===inside.replace(/[^/]+$/,'entrance-south-landing')&&e.from===landing).blocked=true;
    assert.ok(new RoutePlanner(closed).findPath(inside,landing),'the other floor remains an explicit alternative');
  }
  for(let level=2;level<=6;level++){
    const b8=source.floors.find(f=>f.buildingId==='b8'&&f.level===level),b9=source.floors.find(f=>f.buildingId==='b9'&&f.level===level);
    const n=b8.navigation.nodes.find(n=>n.id==='stairs-south');
    assert.deepEqual(n.position,[4,Math.min(...b8.features.find(f=>f.id==='stairs-south').polygon.map(p=>p[1]))]);
    assert.ok(b8.navigation.edges.some(e=>e.to===n.id&&b8.navigation.nodes.find(x=>x.id===e.from).position[0]===4));
    assert.ok(!b9.features.some(f=>f.id==='stairs-southeast'));
  }
});

test('Map Hall reaches Building 2 by a covered external stair, and direct group outdoor approaches require stairs',()=>{
  const hall='b8/f2/room-20',street=out('b3-b2-west');
  for(const [a,b]of [[hall,street],[street,hall]]){
    const r=finder.findPath(a,b);assert.ok(r);
    assert.ok(r.steps.some(s=>s.edgeType==='stairs'&&s.cover==='covered'&&s.instruction.includes('屋根付き外階段')));
    assert.equal(directFinder.findPath(a,b,'accessible'),null);
    assert.equal(finder.findPath(a,b,'shortest',false),null);
  }
  for(const room of ['b7/f2/room-21','b8/f1/room-11','b9/f3/room-31','b10/f2/room-201']){
    assert.ok(finder.findPath(out('main-gate'),room));
    assert.equal(directFinder.findPath(out('main-gate'),room,'accessible'),null);
  }
});

test('the full network can avoid direct exit stairs by using the Building 1 bridge and elevators',()=>{
  for(const room of ['b8/f2/room-20','b7/f1/room-14','b9/f3/room-31','b10/f2/room-201']){
    for(const [a,b]of [[room,out('main-gate')],[out('main-gate'),room]]){
      const route=finder.findPath(a,b,'accessible');assert.ok(route);
      assert.ok(route.pathNodes.some(n=>n.id==='b1/f3/port-eight'));
      assert.ok(route.steps.some(s=>s.edgeType==='elevator'&&s.buildingId==='b1'));
      assert.ok(route.steps.every(s=>s.edgeType!=='stairs'));
      assert.equal(directFinder.findPath(a,b,'accessible'),null);
    }
  }
});

test('the Main Gate route uses the Building 1/31 gap and the tunnel never joins the road by a crossing',()=>{
  const r=finder.findPath(out('b8-south-landing'),out('main-gate'));assert.ok(r);
  for(const id of ['b1-b31-west','b1-b31-path'])assert.ok(r.pathNodes.some(n=>n.id===out(id)));
  assert.ok(r.pathNodes.every(n=>n.outdoorLayer!=='underground'));
  const tunnel=source.manifest.outdoor.nodes.filter(n=>n.layer==='underground');assert.equal(tunnel.length,2);
  const mouth=finder.findPath(out('b1-b8-junction'),out('b8-tunnel-mouth'));assert.equal(mouth.verticalMovements.unmeasured,0);
  const closed=structuredClone(data);closed.navigation.edges.find(e=>e.from===out('b1-b8-junction')&&e.to===out('b8-tunnel-mouth')).blocked=true;
  const throughSouth = new RoutePlanner(closed).findPath(out('b8-tunnel-b11-side'),out('main-gate'));
  assert.ok(throughSouth.pathNodes.some(n => n.id === out('b11-tunnel-exit')));
  closed.navigation.edges.find(e => e.to === out('b11-tunnel-exit')).blocked = true;
  assert.equal(new RoutePlanner(closed).findPath(out('b8-tunnel-b11-side'),out('main-gate')),null);
  assert.ok(!source.manifest.outdoor.links.some(l=>l.to.startsWith('b11/')||l.to.startsWith('b31/')));
});

test('the underground line runs from the 1/8 junction southeast to the walkway north of 11 and clears 25', async () => {
  const {document,window}=parseHTML(await readFile(new URL('../index.html',import.meta.url),'utf8'));
  globalThis.document=document;globalThis.window=window;
  new FloorMap(document.getElementById('map-canvas'),data,source.overview).showOverview(true);
  const lines=document.querySelectorAll('.map-outdoor-underground');
  assert.equal(lines.length,1);
  const [start,end]=lines[0].getAttribute('points').split(' ').map(p=>p.split(',').map(Number));
  const ends=[...document.querySelectorAll('.map-tunnel-end')].map(e=>['cx','cy'].map(a=>Number(e.getAttribute(a))));
  assert.deepEqual(ends,[start,end]);
  const footprint=id=>source.overview.buildings.find(b=>b.id===id).polygon;
  assert.deepEqual(start,finder.getNode(out('b1-b8-junction')).overviewPosition);
  assert.ok(start[0]>footprint('b8')[2][0] && start[0]<footprint('b1')[3][0]);
  assert.deepEqual(end,[75,57]);
  assert.deepEqual(end,finder.getNode(out('b11-tunnel-exit')).overviewPosition);
  assert.ok(end[0]>start[0] && end[1]<footprint('b11')[0][1]);
  assert.equal(document.querySelectorAll('.map-outdoor-frontage').length,7);
  assert.equal(document.querySelectorAll('.map-approach').length,2);
  assert.ok(segmentIsWalkable(start,end,[[0,0],[120,0],[120,100],[0,100]],[footprint('b25')]));
  for (const mode of ['shortest','accessible','indoor','stairs']) {
    const r=finder.findPath(out('b8-south-path'),out('b1-south-west-path'),mode);
    assert.equal(r.totalDistance,6);
    assert.deepEqual(r.pathNodes.map(n=>n.id),['b8-south-path','b1-b8-junction','b1-south-west-path'].map(out));
  }
});

test('11 has two searchable outdoor destinations, with gate and tunnel routes in both directions', () => {
  const places = placeIndex(data, source.overview);
  const hits = searchPlaces(places, '１１号館');
  assert.deepEqual(hits.map(p => p.name).sort(), ['11号館前（地下通路側）', '11号館前（正門側）'].sort());
  assert.ok(!data.buildings.some(b => b.id === 'b11'));
  assert.equal(searchPlaces(places, '正門')[0].kind, 'gate');
  for (const [side, label, position] of [['east', '正門', [86.875,61.25]], ['west','地下通路',[76.125,58.5625]]]) {
    const point = out(`b11-${side}-approach`);
    const [p] = searchPlaces(places, `11号館 ${label}`);
    assert.equal(p.kind,'approach');
    assert.equal(p.nodeId,point);
    assert.deepEqual(p.position,position);
    assert.equal(p.scope,'campus');
    assert.equal(p.buildingId,undefined);
    assert.equal(finder.getNode(point).floor,undefined);
    for (const start of ['main-gate','b1-b8-junction']) {
      for (const [from,to] of [[out(start),point],[point,out(start)]]) {
        assert.equal(finder.findPath(from,to,'shortest',false),null);
        for (const mode of ['shortest','indoor','stairs','accessible']) {
          const route = finder.findPath(from,to,mode);
          assert.ok(route.pathNodes.every(n=>!n.buildingId));
          assert.equal(route.pathNodes.some(n=>n.outdoorLayer==='underground'),start!=='main-gate');
          assert.equal(route.steps.at(-1).nodeId,to);
          assert.equal(route.steps[0].nodeId,from);
          assert.ok(route.steps.some(s=>s.nodeId===out(`b11-${side}-fork`)));
          assert.ok(route.steps.every(s=>!s.nodeId.includes('b11-north-')));
          assert.ok(route.inferredConnections>0);
        }
      }
    }
  }
});

test('authoring rejects false stair accessibility, interior walking exits and noncoincident tunnel mouths',()=>{
  for(const mutate of [
    s=>{s.floors.find(f=>f.buildingId==='b8'&&f.id==='f2').navigation.edges.find(e=>e.type==='stairs').isAccessible=true;},
    s=>{s.manifest.outdoor.links.find(l=>l.to==='b8/f2/entrance-south-landing').to='b8/f2/stairs-south';},
    s=>{s.manifest.outdoor.nodes.find(n=>n.id==='b8-tunnel-mouth').position[0]+=.5;},
    s=>{s.manifest.outdoor.nodes.find(n=>n.id==='b8-tunnel-mouth').layer='bridge';},
    s=>{s.manifest.outdoor.nodes.find(n=>n.approachFor).approachFor='b25';},
    s=>{s.manifest.outdoor.nodes.find(n=>n.approachFor).position[1]-=.25;},
    s=>{s.manifest.outdoor.edges.find(e=>e.frontageOf).frontageOf='missing';},
    s=>{s.manifest.outdoor.edges.find(e=>e.to==='b8-tunnel-b11-side').frontageOf='b11';},
  ]){const bad=structuredClone(source);mutate(bad);assert.ok(validate(bad).length);}
});


test('EV-side stairs retain their constraints when the courtyard gains an explicit northern outdoor approach',()=>{
  const court=out('b7-b10-courtyard');
  for(const start of ['b8/f1/stairs-ev-west','b8/f2/stairs-courtyard']){
    const r=finder.findPath(start,court);assert.ok(r);assert.equal(r.verticalMovements.stairs,1);
    assert.ok(r.steps.some(s=>s.instruction.includes('中庭へ出る')));
    assert.equal(directFinder.findPath(start,court,'accessible'),null);
  }
  const closed=structuredClone(data);
  for(const e of closed.navigation.edges)if(e.from===out('b8-courtyard-door')&&e.to.startsWith('b8/'))e.blocked=true;
  const outside=new RoutePlanner(closed).findPath(court,out('main-gate'));assert.ok(outside);
  assert.ok(outside.pathNodes.every(n=>!n.buildingId));
  closed.navigation.edges.find(e=>e.from===court&&e.to===out('b8-courtyard-north')).blocked=true;
  assert.ok(new RoutePlanner(closed).findPath(court,out('main-gate')),'the new Building 10 doors provide an indoor detour');
  for(const e of closed.navigation.edges)if(e.from.startsWith('campus/outdoor/')&&/^b(?:7|10)\//.test(e.to))e.blocked=true;
  assert.equal(new RoutePlanner(closed).findPath(court,out('main-gate')),null);
  const missing=structuredClone(source);missing.manifest.outdoor.links=missing.manifest.outdoor.links.filter(l=>l.from!=='b8-courtyard-door');
  assert.deepEqual(validate(missing),[],'the explicit north path keeps the courtyard connected without indoor links');
  missing.manifest.outdoor.edges=missing.manifest.outdoor.edges.filter(e=>e.from!=='b7-b10-courtyard');
  assert.ok(validate(missing).some(e=>e.includes('Disconnected outdoor node b7-b10-courtyard')));
});


test('the courtyard north path reaches the 7/8 outdoor approach in both directions without entering a building or using stairs',()=>{
  for(const mode of ['shortest','accessible','indoor','stairs'])for(const [a,b] of [
    [out('b7-b10-courtyard'),out('b7-2f-stair-foot')],
    [out('b7-2f-stair-foot'),out('b7-b10-courtyard')],
  ]){
    const r=finder.findPath(a,b,mode);assert.ok(r);
    assert.ok(r.pathNodes.every(n=>!n.buildingId&&n.outdoorLayer==='ground'));
    for(const id of ['b8-courtyard-north','b7-b8-courtyard-turn'])assert.ok(r.pathNodes.some(n=>n.id===out(id)));
    assert.equal(r.floorChanges,0);assert.equal(r.verticalMovements.unmeasured,0);
    assert.ok(r.steps.every(s=>s.edgeType!=='stairs'));
    assert.equal(finder.findPath(a,b,mode,false),null);
  }
  for(const start of ['b8/f1/stairs-ev-west','b8/f2/stairs-courtyard']){
    const r=finder.findPath(start,out('b7-2f-stair-foot'));assert.ok(r);
    assert.ok(r.pathNodes.some(n=>n.id===out('b7-b10-courtyard')));
    assert.equal(r.verticalMovements.stairs,1);
    assert.equal(directFinder.findPath(start,out('b7-2f-stair-foot'),'accessible'),null);
  }
});


test('the Building 7 external stair belongs to the outdoor approach above the courtyard junction',()=>{
  const f=source.floors.find(f=>f.buildingId==='b7'&&f.id==='f2');
  assert.ok(!f.features.some(f=>f.id==='stairs-outside'));
  const link=source.manifest.outdoor.links.find(l=>l.to==='b7/f2/entrance-outside');
  assert.equal(link.type,'outdoor');assert.equal(link.isAccessible,true);
  const edge=source.manifest.outdoor.edges.find(e=>e.from==='b7-2f-stair-foot'&&e.to==='b7-2f-door');
  assert.equal(edge.type,'stairs');assert.equal(edge.isAccessible,false);
  for(const [a,b,instruction]of[
    [out('b7-2f-stair-foot'),'b7/f2/entrance-outside',/上って/],
    ['b7/f2/entrance-outside',out('b7-2f-stair-foot'),/下りて/],
  ]){
    const r=finder.findPath(a,b);assert.ok(r);assert.equal(r.verticalMovements.stairs,1);
    assert.equal(r.verticalMovements.unmeasured,1);assert.equal(r.floorChanges,0);
    assert.match(r.steps.find(s=>s.edgeType==='stairs').instruction,instruction);
    assert.equal(finder.findPath(a,b,'accessible'),null);
  }
});

test('Building 8 lower-floor doors sit beyond explicit stair segments without a level walking bypass',()=>{
  for(const [level,stair,door,room]of[
    [1,'stairs-west-exit','entrance-south-landing','room-15'],[2,'stairs-south','entrance-south-landing','room-23'],
    [1,'stairs-ev-west','entrance-courtyard','room-13'],[2,'stairs-courtyard','entrance-courtyard','room-21'],
  ]){
    const f=source.floors.find(f=>f.buildingId==='b8'&&f.level===level),prefix=`b8/f${level}/`;
    const stairNode=f.navigation.nodes.find(n=>n.id===stair),doorNode=f.navigation.nodes.find(n=>n.id===door);
    const shape=f.features.find(x=>x.id===stair).polygon;
    if(door==='entrance-south-landing')assert.equal(doorNode.position[1],Math.max(...shape.map(p=>p[1])));
    else assert.equal(doorNode.position[0],Math.min(...shape.map(p=>p[0])));
    assert.notDeepEqual(doorNode.position,stairNode.position);
    for(const [a,b]of [[room,door],[door,room]]){
      const r=finder.findPath(prefix+a,prefix+b);assert.ok(r);
      assert.ok(r.pathNodes.some(n=>n.id===prefix+stair));
      assert.equal(r.verticalMovements.stairs,1);assert.equal(r.verticalMovements.unmeasured,1);assert.equal(r.floorChanges,0);
      assert.equal(directFinder.findPath(prefix+a,prefix+b,'accessible'),null);
    }
    const e=f.navigation.edges.find(e=>e.from===stair&&e.to===door);assert.equal(e.type,'stairs');
    const bad=structuredClone(source),bf=bad.floors.find(x=>x.buildingId==='b8'&&x.level===level);
    bf.navigation.edges.find(x=>x.from===stair&&x.to===door).type='walk';
    assert.ok(validate(bad).some(x=>x.includes('Edge crosses room, void or service area')),'a walk edge cannot cross the stair footprint');
    const outside=source.manifest.outdoor.links.find(l=>l.to===prefix+door);
    assert.equal(outside.type,'outdoor','the stair is counted locally, once');
  }
  for(const level of [1,2]){
    const f=source.floors.find(f=>f.buildingId==='b8'&&f.level===level);
    const stair=f.features.find(x=>x.id===(level===1?'stairs-ev-west':'stairs-courtyard'));
    const ev=f.features.find(x=>x.id==='ev-west');
    assert.ok(Math.max(...stair.polygon.map(p=>p[1]))<Math.min(...ev.polygon.map(p=>p[1])),'courtyard stair is above the EV');
  }
});

test('7-21 and 8-20 use the courtyard shortcut in standard mode, with indoor and closure alternatives',()=>{
  for(const [a,b]of [['b7/f2/room-21','b8/f2/room-20'],['b8/f2/room-20','b7/f2/room-21']]){
    const indoor=finder.findPath(a,b,'indoor');assert.ok(indoor.pathNodes.every(n=>n.buildingId));
    for(const mode of ['shortest','stairs']){
      const r=finder.findPath(a,b,mode);assert.ok(r);
      assert.ok(r.pathNodes.some(n=>n.id===out('b8-courtyard-north')));
      assert.ok(!r.pathNodes.some(n=>['b9','b10'].includes(n.buildingId)));
      assert.ok(r.pathNodes.every(n=>!n.buildingId||n.floor===2));
      assert.equal(r.verticalMovements.stairs,2);assert.equal(r.verticalMovements.unmeasured,2);
      assert.ok(r.routingCost<indoor.totalDistance);assert.equal(r.floorChanges,0);
      assert.equal(finder.findPath(a,b,mode,false),null);
    }
    const closed=structuredClone(data);
    closed.navigation.edges.find(e=>e.from===out('b7-b10-courtyard')&&e.to===out('b8-courtyard-north')).blocked=true;
    const alternative=new RoutePlanner(closed).findPath(a,b);assert.ok(alternative);
    assert.ok(!alternative.pathNodes.some(n=>n.id===out('b8-courtyard-north')));
    for(const edge of closed.navigation.edges.filter(e=>e.from.startsWith('campus/outdoor/')&&/^b(?:7|8|9|10)\//.test(e.to))) edge.blocked=true;
    const inside=new RoutePlanner(closed).findPath(a,b);assert.ok(inside.pathNodes.every(n=>n.buildingId));
    assert.equal(finder.findPath(a,b,'accessible'),null);
  }
});


test('Building 7 2F has a Building 5-facing door between room 7-21 and the male WC with a split corridor junction',async()=>{
  const floor=source.floors.find(f=>f.buildingId==='b7'&&f.id==='f2');
  const feature=floor.features.find(f=>f.id==='entrance-five'),entry=floor.navigation.nodes.find(n=>n.id===feature.entrance);
  const room=floor.rooms.find(r=>r.id==='7-21'),wc=floor.features.find(f=>f.id==='wc-male');
  assert.ok(entry.position[0]>Math.max(...wc.polygon.map(p=>p[0]))&&entry.position[0]<Math.min(...room.polygon.map(p=>p[0])));
  assert.equal(entry.position[1],0);
  assert.deepEqual(auditGeometry([floor]),[]);
  assert.equal(searchPlaces(placeIndex(data),'7号館 5号館側出入口')[0].nodeId,'b7/f2/entrance-five');
  const inside=finder.findPath('b7/f2/room-21','b7/f2/entrance-five','accessible');assert.ok(inside);
  assert.ok(inside.pathNodes.every(n=>n.buildingId==='b7'&&n.floor===2));
  assert.equal(inside.verticalMovements.stairs,0);
  const {document,window}=parseHTML(await readFile(new URL('../index.html',import.meta.url),'utf8'));globalThis.document=document;globalThis.window=window;
  const state=new LocationState(buildingCatalog(data,source.overview),data.viewGroups);state.selectBuilding('b7');state.selectGroupLevel('f2');
  const map=new FloorMap(document.getElementById('map-canvas'),data,source.overview);map.setLocation(state.building,state.floor,state.scope);
  assert.ok(document.querySelector('[data-place="b7/f2/feature/entrance-five"]'));
});

test('the Building 5-facing 2F door has one external stair and leaves the through path independent of its branch',()=>{
  const link=source.manifest.outdoor.links.find(e=>e.to==='b7/f2/entrance-five');
  assert.equal(link.type,'outdoor');assert.equal(link.isAccessible,true);
  const stair=source.manifest.outdoor.edges.find(e=>e.from==='b7-five-stair-foot'&&e.to==='b7-five-2f-door');
  assert.equal(stair.type,'stairs');assert.equal(stair.isAccessible,false);assert.equal(stair.verification,'inferred');
  for(const [a,b,words] of [[out('b7-five-stair-foot'),'b7/f2/entrance-five',/上って/],['b7/f2/entrance-five',out('b7-five-stair-foot'),/下りて/]]){
    const r=finder.findPath(a,b);assert.ok(r);
    assert.deepEqual(r.verticalMovements,{stairs:1,ramps:0,elevators:0,unmeasured:1});
    assert.equal(r.floorChanges,0);assert.match(r.steps.find(s=>s.edgeType==='stairs').instruction,words);
    assert.equal(finder.findPath(a,b,'accessible'),null);assert.equal(finder.findPath(a,b,'shortest',false),null);
  }
  for(const [a,b] of [[out('west-gate'),'b7/f2/room-21'],['b7/f2/room-21',out('west-gate')]]){
    const r=finder.findPath(a,b);assert.ok(r.pathNodes.some(n=>n.id==='b7/f2/entrance-five'));assert.equal(r.verticalMovements.stairs,1);
  }
  const through=finder.findPath(out('b3-front'),out('west-gate'));
  assert.ok(!through.pathNodes.some(n=>[out('b7-five-stair-foot'),out('b7-five-2f-door')].includes(n.id)));
  const closed=structuredClone(data);closed.navigation.edges.find(e=>e.from===out('b7-five-stair-foot')&&e.to===out('b7-five-2f-door')).blocked=true;
  const pf=new RoutePlanner(closed),alternative=pf.findPath('b7/f2/room-21',out('west-gate'));assert.ok(alternative);
  assert.ok(!alternative.pathNodes.some(n=>n.id==='b7/f2/entrance-five'));
  assert.deepEqual(pf.findPath(out('b3-front'),out('west-gate')).pathNodes,through.pathNodes);
});

test('Building 10 2F courtyard doors use the east corridor and one outdoor stair each',async()=>{
  const f=source.floors.find(f=>f.buildingId==='b10'&&f.id==='f2');
  assert.deepEqual(auditGeometry([f]),[]);
  const {document,window}=parseHTML(await readFile(new URL('../index.html',import.meta.url),'utf8'));globalThis.document=document;globalThis.window=window;
  const state=new LocationState(buildingCatalog(data,source.overview),data.viewGroups);state.selectBuilding('b10');state.selectGroupLevel('f2');
  const map=new FloorMap(document.getElementById('map-canvas'),data,source.overview);map.setLocation(state.building,state.floor,state.scope);
  for(const [side,z] of [['upper',12],['lower',82]]){
    const id=`entrance-courtyard-${side}`,inside=`b10/f2/${id}`,foot=out(`b10-courtyard-${side}-foot`);
    assert.deepEqual(f.navigation.nodes.find(n=>n.id===id).position,[50,z]);
    assert.ok(document.querySelector(`[data-place="b10/f2/feature/${id}"]`));
    assert.ok(placeIndex(data).some(p=>p.nodeId===inside));
    assert.equal(finder.findPath('b10/f2/room-201',inside,'accessible').verticalMovements.stairs,0);
    for(const [a,b] of [[foot,inside],[inside,foot]]){
      const r=finder.findPath(a,b);assert.ok(r);
      assert.deepEqual(r.verticalMovements,{stairs:1,ramps:0,elevators:0,unmeasured:1});
      assert.equal(r.floorChanges,0);assert.equal(directFinder.findPath(a,b,'accessible'),null);
    }
    const closed=structuredClone(data);closed.navigation.edges.find(e=>e.from===foot&&e.to===out(`b10-courtyard-${side}-door`)).blocked=true;
    const r=new RoutePlanner(closed).findPath(foot,inside);assert.ok(r);
    assert.ok(!r.pathNodes.some(n=>n.id===out(`b10-courtyard-${side}-door`)));
    assert.ok(r.verticalMovements.stairs>=1);
  }
});

test('Building 7 lower-right stairs are outside, enter 1F only and cannot bypass their stair constraint',()=>{
  const f=source.floors.find(f=>f.buildingId==='b7'&&f.id==='f1'),inside='b7/f1/entrance-courtyard',foot=out('b7-courtyard-foot');
  assert.ok(!f.features.some(x=>x.id==='stairs-west-exit'));
  assert.ok(!f.navigation.nodes.some(x=>x.id==='stairs-west-exit'));
  assert.deepEqual(f.navigation.nodes.find(x=>x.id==='entrance-courtyard').position,[119,37.6]);
  assert.ok(f.outline.some(([x,y])=>x===116&&y===37.6),'the former stair footprint is outside the floor');
  assert.deepEqual(auditGeometry([f]),[]);
  assert.ok(!source.manifest.connections.some(e=>[e.from,e.to].includes(inside)),'no vertical connection to 2F');
  const link=source.manifest.outdoor.links.find(e=>e.from==='b7-courtyard-door');assert.equal(link.to,inside);assert.equal(link.type,'outdoor');
  assert.equal(finder.findPath('b7/f1/room-13',inside,'accessible').verticalMovements.stairs,0);
  for(const [a,b] of [[foot,inside],[inside,foot]]){
    const r=finder.findPath(a,b);assert.ok(r);
    assert.deepEqual(r.verticalMovements,{stairs:1,ramps:0,elevators:0,unmeasured:1});
    assert.equal(r.floorChanges,0);assert.equal(directFinder.findPath(a,b,'accessible'),null);
  }
  const closed=structuredClone(data);closed.navigation.edges.find(e=>e.from===foot&&e.to===out('b7-courtyard-door')).blocked=true;
  const r=new RoutePlanner(closed).findPath(foot,inside);assert.ok(r);
  assert.ok(!r.pathNodes.some(n=>n.id===out('b7-courtyard-door')),'alternatives must enter through another registered door');
});
