import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseHTML } from "linkedom";
import { readData } from "../scripts/read-data.mjs";
import { compileCampus } from "../.checks/data/compile.js";
import { validateSources } from "../.checks/data/validate.js";
import { placeIndex, buildingCatalog } from "../.checks/data/places.js";
import { RoutePlanner } from "../.checks/pathfinding/RoutePlanner.js";
import { FloorMap } from "../.checks/ui/FloorMap.js";
import { SearchPanel } from "../.checks/ui/SearchPanel.js";
const source = await readData();
const compile = (s) => compileCampus(s.manifest, s.buildings, s.floors);
const validate = (s) => validateSources(s.manifest, s.buildings, s.floors, s.sources, s.overview);
const campus = compile(source), places = placeIndex(campus, source.overview);

test("Building 3 has distinct Building 8/New East Gate-facing entrances and reaches Building 20 via West Gate", () => {
  const entries = places.filter((p) => p.buildingId === "b3" && p.kind === "entrance");
  assert.deepEqual(entries.map((p) => p.featureId), ["entrance-north", "entrance-south"]);
  const finder = new RoutePlanner(campus);
  for (const mode of ["shortest", "accessible", "indoor", "stairs"])
    for (const [a, b] of [["b3/f4/room-401", "b20/f4/room-420"], ["b20/f4/room-420", "b3/f4/room-401"]]) {
      const route = finder.findPath(a, b, mode);
      assert.ok(route, `${a} -> ${b} ${mode}`);
      const ids = route.pathNodes.map((n) => n.id);
      assert.ok(ids.some(id=>["b3/f1/entrance-north","b3/f1/entrance-south"].includes(id)));
      for (const id of ["campus/outdoor/west-gate", "b20/f1/entrance-right"])
        assert.ok(ids.includes(id), id);
      assert.equal(route.floorChanges, 6);
      assert.equal(route.distanceUnit, "schematic");
      assert.equal(route.estimatedMinutes, 0);
      assert.ok(route.steps.some((s) => s.instruction.includes("屋外へ出る")));
      assert.ok(route.steps.some((s) => s.instruction.includes("へ入る")));
      assert.ok(route.steps.every((s) => !/undefined|NaN/.test(s.instruction)));
      for (const n of route.pathNodes.filter((n) => !n.buildingId)) {
        assert.equal(n.floor, undefined);
        assert.ok(["ground", "bridge"].includes(n.outdoorLayer));
        if (mode === "accessible") assert.equal(n.outdoorLayer, "ground");
      }
      if (mode === "accessible") assert.ok(!route.steps.some((s) => s.edgeType === "stairs"));
      assert.equal(finder.findPath(a, b, mode, false), null);
    }
  const west = places.find((p) => p.id === "campus/gate/west");
  assert.equal(west.nodeId, "campus/outdoor/west-gate");
  assert.ok(finder.findPath(west.nodeId, "b20/f1/room-113"));
  for (const id of ["east", "new-east"])
    assert.ok(places.find(p => p.id === `campus/gate/${id}`).nodeId);
  assert.equal(places.find(p => p.id === "campus/gate/main").nodeId,"campus/outdoor/main-gate");
  assert.ok(finder.findPath("b3/f1/entrance-south", "b3/f1/entrance-north"));
});

test("Building 1 entrances face Building 2 and East Gate and connect to the campus network", () => {
  const finder = new RoutePlanner(campus);
  const links=source.manifest.outdoor.links;
  assert.equal(links.find(l=>l.to==='b1/f1/entry-top-left').from,'b1-b2-door-left');
  assert.equal(links.find(l=>l.to==='b1/f1/entry-right').from,'b1-lobby-door');
  const footprint=source.overview.buildings.find(b=>b.id==='b1').polygon;
  const [nw,ne,se]=footprint;
  const node=id=>source.manifest.outdoor.nodes.find(n=>n.id===id).position;
  for (const [side,x] of [['left',28],['right',55]]) {
    const id=`b1/f1/entry-top-${side}`, outdoor=`b1-b2-door-${side}`,t=(x-8)/62;
    assert.equal(links.find(l=>l.to===id).from,outdoor);
    assert.deepEqual(node(outdoor),nw.map((v,i)=>v+t*(ne[i]-v)));
    for (const mode of ['shortest','accessible','indoor','stairs']) for (const [a,b] of [[id,'campus/outdoor/east-gate'],['campus/outdoor/east-gate',id]]) {
      const route=finder.findPath(a,b,mode);assert.ok(route);
      assert.ok(route.pathNodes.some(n=>source.manifest.outdoor.links.some(l=>l.to.startsWith('b1/f1/')&&n.id===`campus/outdoor/${l.from}`)));
      assert.equal(route.floorChanges,0);
      assert.ok(route.steps.every(s=>s.edgeType!=='stairs'));
      assert.equal(finder.findPath(a,b,mode,false),null);
    }
  }
  assert.deepEqual(node('b1-lobby-door'),[(ne[0]+se[0])/2,(ne[1]+se[1])/2]);
  for(const mode of ['shortest','accessible','indoor','stairs']) for(const gate of ['east','new-east','west']){
    const place=places.find(p=>p.id===`campus/gate/${gate}`);
    for(const [a,b]of[[place.nodeId,'b1/f8/room-804'],['b1/f8/room-804',place.nodeId]]){
      const route=finder.findPath(a,b,mode);assert.ok(route,`${gate}: ${mode}`);
      assert.ok(route.pathNodes.some(n=>!n.buildingId));
      assert.ok(route.steps.every(s=>!/undefined|NaN/.test(s.instruction)));
      assert.equal(finder.findPath(a,b,mode,false),null);
    }
  }
  assert.equal(finder.findPath('b1/f1/entry-top-left','b6/f1/entry-left'),null);
});

test("Building 5 uses an explicit external stair to its 2F Building 7-facing entrance near Building 3", () => {
  const finder=new RoutePlanner(campus),id='b5/f2/entrance-side';
  const landing=source.manifest.outdoor.nodes.find(n=>n.id==='b5-2f-door');
  const [,,east,west]=source.overview.buildings.find(b=>b.id==='b5').polygon;
  const fraction=(east[0]-landing.position[0])/(east[0]-west[0]);
  assert.ok(fraction>0&&fraction<.25,'the representative point is near the Building 3 end of the Building 7-facing wall');
  for(const [a,b]of[['b3/f1/room-103',id],[id,'b3/f1/room-103']]){
    const route=finder.findPath(a,b);assert.ok(route);
    assert.ok(route.steps.some(s=>s.edgeType==='stairs'&&s.instruction.includes('外階段')));
    assert.ok(route.pathNodes.some(n=>n.id===id&&n.floor===2));
    assert.equal(finder.findPath(a,b,'accessible'),null);
  }
});

test("New East Gate supports both the Building 3 passageway and the outdoor route between Buildings 2 and 3", () => {
  const gate='campus/outdoor/new-east-gate',dest='b5/f2/entrance-side';
  const bypassClosed=structuredClone(campus);
  bypassClosed.navigation.edges.find(e=>e.from==='campus/outdoor/b3-b2-west'&&e.to==='campus/outdoor/b3-b2-mid').blocked=true;
  const passage=new RoutePlanner(bypassClosed).findPath(gate,dest);
  assert.ok(passage);
  for(const id of ['b3/f1/entrance-south','b3/f1/entrance-north'])assert.ok(passage.pathNodes.some(n=>n.id===id));
  assert.equal(passage.pathNodes.filter(n=>n.buildingId==='b3').every(n=>n.floor===1),true);
  const passageClosed=structuredClone(campus);
  passageClosed.navigation.edges.find(e=>e.from==='campus/outdoor/b3-south'&&e.to==='b3/f1/entrance-south').blocked=true;
  const bypass=new RoutePlanner(passageClosed).findPath(gate,dest);
  assert.ok(bypass.pathNodes.some(n=>n.id==='campus/outdoor/b3-b2-mid'));
  assert.ok(!bypass.pathNodes.some(n=>n.buildingId==='b3'));
  const third=source.floors.find(f=>f.buildingId==='b3'&&f.id==='f1');
  assert.ok(third.features.filter(f=>f.type==='entrance').every(f=>f.description.includes('自動ドア')));
});

test("Outdoor costs and topology are independent of arbitrary indoor 3D origins and floor numbers", () => {
  const changed = structuredClone(source);
  for (const b of changed.buildings) { b.origin = [50000, 700, -30000]; b.rotation = 1.25; }
  const route = (s) => new RoutePlanner(compile(s)).findPath("b3/f1/room-103", "b20/f2/room-210");
  const a = route(source), b = route(changed);
  assert.deepEqual(a.pathNodes.map((n) => n.id), b.pathNodes.map((n) => n.id));
  assert.equal(a.totalDistance, b.totalDistance);
});

test("Outdoor authoring rejects shortcuts through buildings, false layer transfers and non-entrance links", () => {
  assert.deepEqual(validate(source), []);
  const check = (mutate, pattern) => {
    const s = structuredClone(source); mutate(s.manifest.outdoor);
    assert.ok(validate(s).some((e) => pattern.test(e)), validate(s).join("\n"));
  };
  check((o) => o.edges.push({ ...o.edges[0], from: "b3-front", to: "avenue-west" }), /Outdoor edge crosses building/);
  check((o) => o.nodes.find((n) => n.id === "b12-east").layer = "bridge", /layer transfer needs explicit/);
  check((o) => o.links[0].to = "b3/f1/room-103", /must use a building entrance/);
  check((o) => o.links[0].to = "b3/f1/missing", /Missing outdoor entrance endpoint/);
  check((o) => o.edges[0].widthClass = "10m", /Invalid outdoor width/);
  check((o) => o.nodes.find((n) => n.gateId).gateId = "main", /Invalid outdoor gate binding/);
  check((o) => o.nodes[0].position = [o.nodes[0].position[0] - 1, o.nodes[0].position[1]], /must be on building overview boundary/);
  const closed = structuredClone(source);
  closed.manifest.outdoor.edges.find((e) => e.to === "west-gate").blocked = true;
  // Isolate the original crossing: the new library ground path is a valid second bypass.
  for (const e of closed.manifest.outdoor.edges)
    if ((e.from === "b15-south-junction" && e.to === "b15-southwest") || (e.from === "west-gate" && e.to === "b12-ground-north")) e.blocked = true;
  assert.deepEqual(validate(closed), []);
  const alternative = new RoutePlanner(compile(closed)).findPath("b3/f1/room-103", "b20/f1/room-113");
  assert.ok(alternative.steps.some(s => s.edgeType === "stairs"));
  assert.equal(new RoutePlanner(compile(closed)).findPath("b3/f1/room-103", "b20/f1/room-113", "accessible"), null);
});

test("Overview renders outdoor route segments while indoor plans keep their own coordinates", async () => {
  const { document, window } = parseHTML(await readFile(new URL("../index.html", import.meta.url), "utf8"));
  globalThis.document = document; globalThis.window = window;
  const map = new FloorMap(document.getElementById("map-canvas"), campus, source.overview);
  const route = new RoutePlanner(campus).findPath("b3/f1/room-103", "b20/f1/room-113");
  map.setRoute(route); map.showOverview(true);
  const positions = new Map(source.manifest.outdoor.nodes.map(n => [n.id, n.position]));
  const visible = source.manifest.outdoor.edges.filter(e =>
    !e.blocked && e.access !== "staff" && positions.get(e.from).some((v,i) => v !== positions.get(e.to)[i]));
  assert.equal(document.querySelectorAll(".map-outdoor-path").length, visible.length);
  for (const path of document.querySelectorAll(".map-outdoor-path")) {
    const [start, end] = path.getAttribute("points").split(" ");
    assert.notEqual(start,end);
  }
  assert.ok(document.querySelectorAll(".map-route").length > 0);
  assert.equal(document.querySelectorAll(".map-route-marker").length, 2);
  assert.match(document.querySelector("#map-canvas svg").getAttribute("aria-label"), /北が上/);
  assert.equal(document.querySelectorAll(".map-north-arrow").length, 1);
  assert.equal(document.querySelector("#map-caption a").getAttribute("href"), "https://maps.gsi.go.jp/development/ichiran.html");
  assert.match(document.querySelector('[data-place="campus/gate/west"]').getAttribute("aria-label"), /参考ルートあり/);
  assert.match(document.querySelector('[data-place="campus/gate/main"]').getAttribute("aria-label"), /参考ルートあり/);
  const catalog = buildingCatalog(campus, source.overview);
  for (const id of ["b3", "b20"]) {
    const building = catalog.find((b) => b.id === id);
    map.setLocation(building, building.data.floors.find((f) => f.level === 1));
    map.showOverview(false);
    assert.equal(document.querySelectorAll(".map-north-arrow,#map-caption a").length, 0);
    assert.ok(document.querySelectorAll(".map-route").length > 0);
    assert.equal(document.querySelectorAll(".map-outdoor-path").length, 0);
  }
  const panel = new SearchPanel(places); panel.updateSummary(route);
  assert.equal(document.getElementById("summary-distance").textContent, "未測定");
  assert.equal(document.getElementById("summary-time").textContent, "未測定");
  assert.match(document.getElementById("route-confidence").textContent, /屋外はキャンパス図/);
  map.showOverview(true); map.setRoute(null);
  assert.equal(document.querySelectorAll(".map-route,.map-route-marker").length, 0);
});

test("Aerial reference metadata preserves attribution and rejects invalid scales, dates and source bindings", () => {
  assert.equal(source.manifest.coordinateUnit, "schematic");
  assert.equal(source.overview.reference.imageryDate, null);
  for (const [mutate, pattern] of [
    [(s) => s.overview.reference.pixelsPerUnit = 0, /Invalid overview reference scale/],
    [(s) => s.overview.reference.tileOrigin = [2 ** 18, 0], /Invalid overview reference tile origin/],
    [(s) => s.overview.reference.retrievedAt = "unknown", /Invalid overview reference date/],
    [(s) => s.overview.reference.attribution.url = "javascript:alert(1)", /Invalid overview attribution/],
    [(s) => s.manifest.outdoor.positionSourceId = "missing", /Unknown outdoor position source/],
  ]) {
    const s = structuredClone(source); mutate(s);
    assert.ok(validate(s).some((error) => pattern.test(error)));
  }
});
