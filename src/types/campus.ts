export type RoomCategory =
  "lecture" | "lab" | "office" | "facility" | "lounge" | "restroom" | "unknown";
export type Point2 = [number, number];
export type Verification = "diagram" | "inferred" | "verified";
export type WeatherCover = "indoor" | "covered" | "open" | "unknown";

/** Display membership never creates a navigation connection. Floor mappings are explicit. */
export interface BuildingViewGroup {
  id: string;
  name: string;
  buildingIds: string[];
  status: "pending" | "ready";
  verification: Verification;
  notes?: string[];
  levels: Array<{
    id: string;
    label: string;
    floors: Array<{ buildingId: string; floorId: string }>;
  }>;
}

export interface DisplayScope {
  key: string;
  label: string;
  buildingIds: string[];
  floors: Array<{ buildingId: string; floorId: string }>;
  group?: BuildingViewGroup;
  levelId?: string;
}
export interface FloorFeature {
  id: string;
  label: string;
  type: "stairs" | "elevator" | "restroom" | "aed" | "entrance" | "service" | "pit";
  polygon: Point2[];
  aliases?: string[];
  mapLabel?: string;
  entrance?: string; // Floor-local navigation ID in source files.
  entranceNodeId?: string; // Qualified navigation ID after compilation.
  description?: string;
  restroomType?: "male" | "female" | "multipurpose" | "all-gender";
}

export type PlaceKind =
  "room" | "restroom" | "elevator" | "stairs" | "aed" | "entrance" | "gate" | "approach";
interface PlaceBase {
  id: string;
  name: string;
  kind: PlaceKind;
  position: Point2;
  polygon?: Point2[];
  aliases: string[];
  nodeId?: string;
  approachRoomId?: string;
  approachRoomName?: string;
  roomId?: string;
  featureId?: string;
  description?: string;
  restroomType?: FloorFeature["restroomType"];
}
export interface BuildingPlace extends PlaceBase {
  scope: "building";
  kind: Exclude<PlaceKind, "gate" | "approach">;
  buildingId: string;
  floorLevel: number;
  floorLabel: string;
  buildingName: string;
}
interface OutdoorPlace extends PlaceBase {
  scope: "campus";
  buildingId?: undefined;
  floorLevel?: undefined;
  floorLabel?: undefined;
}
export type CampusPlace = OutdoorPlace & (
  | { kind: "gate"; buildingName?: undefined }
  | { kind: "approach"; approachFor: string; buildingName: string; nodeId: string }
);
export type Place = BuildingPlace | CampusPlace;

export interface RoomBox {
  x: number; // Center or origin X
  z: number; // Center or origin Z
  w: number; // Width (X span)
  d: number; // Depth (Z span)
  h?: number; // Height (defaults to standard floor room height ~3.2m)
}

export interface Room {
  id: string;
  mapLabel?: string;
  name: string;
  aliases: string[];
  category: RoomCategory;
  spaceType?: "room" | "area"; // Visual enclosure; does not grant route access.
  capacity?: number;
  box: RoomBox;
  entranceNodeId?: string;
  approachRoomId?: string; // Guide only to this room's corridor side, without entering it.
  passThrough?: boolean; // Explicit public circulation area, drawn as a low zone in 3D.
  polygon?: Point2[];
  verification?: Verification;
  floorLevel: number;
  buildingId: string;
  color?: string;
  description?: string;
}

export interface FloorSlab {
  x: number;
  z: number;
  w: number;
  d: number;
}

export interface Floor {
  id: string;
  level: number;
  label: string;
  elevation: number; // Base height in the campus coordinate unit.
  slab: FloorSlab; // Floor boundary
  rooms: Room[];
  outline?: Point2[];
  voids?: Point2[][];
  features?: FloorFeature[];
  sourceId?: string;
  notes?: string[];
  stackIndex?: number;
}

export interface Building {
  id: string;
  name: string;
  code: string;
  color: string;
  origin: [number, number, number]; // [x, y, z] in world coordinates
  floors: Floor[];
  rotation?: number; // Radians around Y; local X/Z -> world X/Z.
}

export type NavNodeType =
  | "room_entrance"
  | "facility_entrance"
  | "corridor"
  | "stairs"
  | "elevator"
  | "outdoor"
  | "preset";

export interface NavNode {
  id: string;
  name: string;
  position: [number, number, number]; // World [x, y, z] in the campus coordinate unit.
  floor?: number; // Absent for campus outdoor nodes; level zero remains a valid indoor floor.
  buildingId?: string;
  overviewPosition?: Point2; // Campus diagram frame, independent of indoor 3D coordinates.
  outdoorLayer?: "ground" | "bridge" | "underground";
  gateId?: string;
  approachFor?: string; // Overview building served from outside. Never an indoor location.
  type: NavNodeType;
  isPreset?: boolean;
}

export type NavEdgeType = "walk" | "stairs" | "ramp" | "elevator" | "bridge" | "outdoor";

export interface NavEdge {
  frontageOf?: string; // Ground walkway along a building, independent of routing costs.
  accessFor?: string; // Building served by an access spur.
  throughPenalty?: number; // Extra reference cost when neither endpoint belongs to accessFor.
  access?: "public" | "staff"; // Staff-only links are retained but excluded from public guidance.
  passageWidth?: number; // Schematic drawing width of a cross-building corridor; never a measured clearance.
  from: string;
  to: string;
  distance?: number; // Measured-map length; only measured coordinates allow a Euclidean fallback.
  routingCost?: number; // Dimensionless reference cost, independent of drawing coordinates.
  cover?: WeatherCover;
  floorChanges?: number; // Explicit physical floor transitions, including cross-building links.
  type: NavEdgeType;
  isIndoor: boolean;
  isAccessible: boolean; // True for flat walk/elevator/ramp; False for stairs
  instruction?: string; // Guide message when traversing this edge
  reverseInstruction?: string;
  verification?: Verification;
  bidirectional?: boolean;
  blocked?: boolean;
  widthClass?: "unknown" | "wide" | "narrow"; // Qualitative reference only, not a measured width.
}

export interface CampusData {
  campusName: string;
  coordinateUnit?: "meters" | "schematic";
  buildings: Building[];
  viewGroups?: BuildingViewGroup[];
  outdoorStructures?: Array<{
    id: string;
    name: string;
    type: "bridge" | "plaza" | "gate";
    box: RoomBox & { y?: number };
    color?: string;
  }>;
  navigation: {
    nodes: NavNode[];
    edges: NavEdge[];
  };
}

export type RouteFilterType = "shortest" | "accessible" | "indoor" | "stairs";

export interface RouteStep {
  stepNumber: number;
  instruction: string;
  nodeId: string;
  position: [number, number, number];
  floor?: number;
  buildingId?: string;
  edgeType?: NavEdgeType;
  distance: number;
  cover?: WeatherCover;
}

export interface RouteResult {
  endpointNotes?: string[];
  pathNodes: NavNode[];
  totalDistance: number;
  estimatedMinutes: number;
  floorChanges: number;
  steps: RouteStep[];
  distanceUnit: "meters" | "schematic";
  inferredConnections: number;
  routingCost?: number;
  verticalMovements?: { stairs: number; ramps: number; elevators: number; unmeasured: number };
}
