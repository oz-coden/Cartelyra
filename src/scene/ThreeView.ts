import * as THREE from "three";
import type { CampusData, DisplayScope, NavEdge, NavNode, RouteResult, RouteStep } from "../types/campus";
import type { ScreenPoint } from "../ui/SelectionPopover";
import type { SceneHost } from "./SceneManager";
import { SceneManager } from "./SceneManager";
import { BuildingRenderer } from "./BuildingRenderer";
import { ExplodeController } from "./ExplodeController";
import { RouteRenderer } from "./RouteRenderer";
import { RaycastPicker } from "./RaycastPicker";

/** Loaded only when selected; the default SVG map never needs WebGL. */
export class ThreeView {
  private scene: SceneHost;
  private buildings: BuildingRenderer;
  private routes: RouteRenderer[] = [];
  private result: RouteResult | null = null;
  private buildingId: string | null = null;
  private floor: number | null = null;
  private all = false;
  private readonly connectionsToDraw: { a: NavNode; b: NavNode; edge: NavEdge }[];
  private dark = false;
  private scope?: DisplayScope;
  private needsImmediateFit = false;
  private connections = new THREE.Group();
  public explode: ExplodeController;
  public picker: RaycastPicker;
  public onViewChange: (() => void) | null = null;
  public onPlaceSelect: ((id: string) => void) | null = null;
  constructor(
    private data: CampusData,
    container: HTMLElement,
    scene?: SceneHost,
  ) {
    this.scene = scene ?? new SceneManager(container);
    this.scene.onFrame = () => this.onViewChange?.();
    this.scene.advance = seconds => {
      for (const route of this.routes) route.advance(seconds);
      return this.routes.length > 0;
    };
    const nodes = new Map(data.navigation.nodes.map(n => [n.id, n]));
    this.connectionsToDraw = data.navigation.edges.flatMap(edge => {
      const a = nodes.get(edge.from)!, b = nodes.get(edge.to)!;
      return !edge.blocked && a.buildingId && b.buildingId && a.buildingId !== b.buildingId
        ? [{ a, b, edge }] : [];
    });
    this.buildings = new BuildingRenderer(data, []);
    this.scene.scene.add(this.buildings.rootGroup);
    this.connections.userData.type = "building-connections";
    this.scene.scene.add(this.connections);
    this.explode = new ExplodeController(this.buildings);
    this.explode.onUpdateCallback = () => {
      this.routes.forEach((r) => r.updatePositions());
      this.renderConnections();
      this.scene.setSceneBounds?.(this.visibleBounds());
      this.scene.requestRender?.();
      this.onViewChange?.();
    };
    this.picker = new RaycastPicker(
      this.scene.camera,
      this.scene.renderer.domElement,
      this.buildings,
    );
    this.picker.onPlaceSelect = (id) => this.onPlaceSelect?.(id);
  }
  public setLocation(
    buildingId: string | null,
    floor: number | null,
    all: boolean,
    scope?: DisplayScope,
  ) {
    const scopeKey = scope?.key ?? buildingId;
    if (scopeKey !== (this.scope?.key ?? this.buildingId)) this.needsImmediateFit = true;
    const changed =
      this.buildingId !== buildingId ||
      this.floor !== floor ||
      this.all !== all || this.scope?.key !== scope?.key || this.scope?.levelId !== scope?.levelId;
    if (!changed) return;
    this.buildingId = buildingId;
    this.floor = floor;
    this.all = all;
    this.scope = scope;
    this.buildings.setBuildings(scope?.buildingIds ?? (buildingId ? [buildingId] : []));
    this.explode.setLocation(buildingId, floor, all, scope);
    this.renderRoute(this.result);
  }
  public setActive(active: boolean) {
    this.scene.setActive(active);
  }
  public setTheme(dark: boolean) {
    this.dark = dark;
    this.scene.setDarkTheme(dark);
    this.buildings.setDarkTheme(dark);
    this.renderConnections();
    this.routes.forEach((r) => r.setDarkTheme(dark));
  }
  public renderRoute(result: RouteResult | null) {
    this.result = result;
    this.scene.requestRender?.();
    this.routes.forEach((r) => r.dispose());
    this.routes = [];
    let segment: RouteResult["pathNodes"] = [];
    const flush = () => {
      if (segment.length) {
        const renderer = new RouteRenderer(this.scene.scene);
        renderer.setDarkTheme(this.dark);
        renderer.renderRoute(
          segment,
          (node) => this.buildings.getNodeWorldPosition(node),
          { startId: result!.pathNodes[0].id, goalId: result!.pathNodes.at(-1)!.id },
        );
        this.routes.push(renderer);
      }
      segment = [];
    };
    for (const node of result?.pathNodes ?? []) {
      if (this.nodeVisible(node))
        segment.push(node);
      else flush();
    }
    flush();
  }
  private nodeVisible(node: NavNode) {
    const group = this.buildings.floorGroups.get(`${node.buildingId}_f${node.floor}`);
    return !!group?.visible && !!group.parent?.visible;
  }
  private renderConnections() {
    for (const object of [...this.connections.children]) {
      if (object instanceof THREE.Line || object instanceof THREE.Mesh) { object.geometry.dispose(); (object.material as THREE.Material).dispose(); }
      this.connections.remove(object);
    }
    for (const { a, b, edge } of this.connectionsToDraw) {
      if (!this.nodeVisible(a) || !this.nodeVisible(b)) continue;
      if (edge.passageWidth !== undefined) {
        const p = this.buildings.getNodeWorldPosition(a), q = this.buildings.getNodeWorldPosition(b);
        const dx = q.x - p.x, dz = q.z - p.z, length = Math.hypot(dx, dz);
        if (length < 1e-7) continue;
        const nx = -dz / length * edge.passageWidth / 2, nz = dx / length * edge.passageWidth / 2;
        const vertices = [p.x+nx,p.y,p.z+nz, q.x+nx,q.y,q.z+nz, q.x-nx,q.y,q.z-nz, p.x-nx,p.y,p.z-nz];
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
        geometry.setIndex([0, 2, 1, 0, 3, 2]); geometry.computeVertexNormals();
        const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({color: this.dark ? 0x354357 : 0xdde3eb, side: THREE.DoubleSide}));
        mesh.userData.passage = true; mesh.userData.cover = edge.cover;
        this.connections.add(mesh); continue;
      }
      const geometry = new THREE.BufferGeometry().setFromPoints([a, b].map(n => this.buildings.getNodeWorldPosition(n).add(new THREE.Vector3(0, .2, 0))));
      this.connections.add(new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: 0x8a99af })));
    }
  }
  public getPlaceAnchor(id: string): ScreenPoint | null {
    const mesh = this.buildings.placeMeshes.find(
      (m) => m.userData.placeId === id,
    );
    if (!mesh) return null;
    for (let parent: THREE.Object3D | null = mesh; parent; parent = parent.parent)
      if (!parent.visible) return null;
    mesh.updateWorldMatrix(true, false);
    const box = new THREE.Box3().setFromObject(mesh);
    const point = mesh.userData.labelAnchor
      ? mesh.localToWorld(new THREE.Vector3().fromArray(mesh.userData.labelAnchor))
      : box.getCenter(new THREE.Vector3()).setY(box.max.y);
    this.scene.camera.updateMatrixWorld();
    point.project(this.scene.camera);
    if (
      point.z < -1 || point.z > 1 ||
      Math.abs(point.x) > 1 || Math.abs(point.y) > 1
    ) return null;
    const rect = this.scene.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: rect.left + (point.x + 1) * rect.width / 2,
      y: rect.top + (1 - point.y) * rect.height / 2,
    };
  }
  public selectPlace(id: string | null) {
    this.buildings.highlightPlace(id);
    this.scene.requestRender?.();
  }
  public focusStep(step: RouteStep) {
    const node = this.data.navigation.nodes.find((n) => n.id === step.nodeId);
    if (node) {
      const point = this.buildings.getNodeWorldPosition(node);
      this.scene.flyTo(
        point,
        point.clone().add(new THREE.Vector3(36, 42, 42)),
        this.needsImmediateFit ? 0 : 500,
      );
      this.needsImmediateFit = false;
    }
  }
  public reset() {
    this.scene.resize();
    const box = this.visibleBounds();
    if (box.isEmpty()) return;
    this.scene.setSceneBounds?.(box);
    const center = box.getCenter(new THREE.Vector3()),
      size = box.getSize(new THREE.Vector3());
    const angle = (this.scene.camera.fov * Math.PI) / 360,
      fit =
        (Math.max(
          size.y,
          size.x / Math.max(this.scene.camera.aspect, 0.3),
          size.z,
        ) /
          Math.tan(angle)) *
        0.8;
    this.scene.flyTo(
      center,
      center.clone().add(new THREE.Vector3(fit * 0.55, fit * 0.7, fit * 0.65)),
      this.needsImmediateFit ? 0 : 500,
    );
    this.needsImmediateFit = false;
  }
  private visibleBounds() {
    const box = new THREE.Box3();
    for (const group of this.buildings.floorGroups.values())
      if (group.visible && group.parent?.visible)
        box.union(new THREE.Box3().setFromObject(group));
    return box;
  }
}
