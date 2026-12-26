import type { Building, CampusData, Place } from "../types/campus";
import type { CampusOverview } from "./schema";
import { bounds, interiorPoint, worldToLocal } from "./geometry.js";

export interface BuildingEntry {
  id: string;
  name: string;
  data?: Building;
}
export const featurePlaceId = (
  buildingId: string,
  floorId: string,
  featureId: string,
) => `${buildingId}/${floorId}/feature/${featureId}`;

export function buildingCatalog(
  campus: CampusData,
  overview: CampusOverview,
): BuildingEntry[] {
  const entries = new Map<string, BuildingEntry>(
    overview.buildings.map((b) => [b.id, { id: b.id, name: b.name }]),
  );
  for (const building of campus.buildings)
    entries.set(building.id, {
      id: building.id,
      name: building.name,
      data: building,
    });
  return [...entries.values()].sort((a, b) =>
    a.name.localeCompare(b.name, "ja", { numeric: true }),
  );
}

export function placeIndex(
  campus: CampusData,
  overview?: CampusOverview,
): Place[] {
  const places: Place[] = [],
    indexedNodes = new Set<string>();
  for (const building of campus.buildings)
    for (const floor of building.floors) {
      const context = {
        scope: "building" as const,
        buildingId: building.id,
        buildingName: building.name,
        floorLevel: floor.level,
        floorLabel: floor.label,
      };
      for (const room of floor.rooms) {
        const approach = floor.rooms.find((r) => r.id === room.approachRoomId);
        places.push({
          ...context,
          id: room.id,
          name: room.name,
          kind: "room",
          roomId: room.id,
          nodeId: approach?.entranceNodeId ?? room.entranceNodeId,
          approachRoomId: approach?.id,
          approachRoomName: approach?.name,
          position: room.polygon ? interiorPoint(room.polygon) : [room.box.x, room.box.z],
          polygon: room.polygon,
          aliases: [room.id, ...room.aliases],
          description: room.description,
        });
        if (room.entranceNodeId) indexedNodes.add(room.entranceNodeId);
      }
      for (const feature of floor.features ?? []) {
        if (!["restroom", "elevator", "stairs", "aed", "entrance"].includes(feature.type))
          continue;
        const box = bounds(feature.polygon);
        const aliases = [...(feature.aliases ?? []), feature.label];
        if (feature.type === "restroom")
          aliases.push(
            "WC",
            "トイレ",
            "お手洗い",
            "便所",
            ...(feature.restroomType === "male"
              ? ["男子", "男性"]
              : feature.restroomType === "female"
                ? ["女子", "女性"]
                : feature.restroomType === "multipurpose"
                  ? ["多目的"]
                  : feature.restroomType === "all-gender"
                    ? ["共用"]
                    : []),
          );
        if (feature.type === "elevator") aliases.push("EV", "エレベーター", "エレベータ");
        if (feature.type === "aed") aliases.push("AED", "自動体外式除細動器");
        if (feature.type === "entrance") aliases.push("入口", "出入口", "entrance");
        places.push({
          ...context,
          id: featurePlaceId(building.id, floor.id, feature.id),
          featureId: feature.id,
          name: feature.label,
          kind: feature.type as "restroom" | "elevator" | "stairs" | "aed" | "entrance",
          position: [box.x, box.z],
          polygon: feature.polygon,
          aliases,
          nodeId: feature.entranceNodeId,
          description: feature.description,
          restroomType: feature.restroomType,
        });
        if (feature.entranceNodeId) indexedNodes.add(feature.entranceNodeId);
      }
      for (const node of campus.navigation.nodes) {
        if (
          !node.isPreset ||
          indexedNodes.has(node.id) ||
          node.buildingId !== building.id ||
          node.floor !== floor.level
        )
          continue;
        places.push({
          ...context,
          id: node.id,
          nodeId: node.id,
          kind: "entrance",
          name: node.name,
          position: worldToLocal(building, node.position),
          aliases: [node.name],
        });
      }
    }
  for (const gate of overview?.gates ?? [])
    places.push({
      id: `campus/gate/${gate.id}`,
      name: gate.name,
      kind: "gate",
      scope: "campus",
      position: gate.position,
      nodeId: campus.navigation.nodes.find((n) => n.gateId === gate.id)?.id,
      aliases: [...(gate.aliases ?? []), "門", "gate"],
      description: gate.description,
    });
  if (overview) for (const node of campus.navigation.nodes) {
    if (!node.approachFor || !node.overviewPosition) continue;
    const building = overview.buildings.find(b => b.id === node.approachFor);
    if (!building) continue;
    places.push({
      id: node.id, nodeId: node.id, name: node.name, position: node.overviewPosition,
      kind: "approach", scope: "campus", approachFor: building.id, buildingName: building.name,
      aliases: [building.name, building.name.replace(/号館$/, ""), `${building.name}前`, "建物前", "屋外"],
    });
  }
  return places;
}

export const placeContext = (place: Place) =>
  place.scope === "campus"
    ? place.kind === "approach" ? "キャンパス / 建物前（屋外）" : "キャンパス / 門"
    : `${place.buildingName} ${place.floorLabel}`;
export const placeDisplayName = (place: Place) =>
  place.kind === "approach" ? place.name : `${place.name}（${placeContext(place)}）`;
export const placeRouteNotice = (place: Place) =>
  place.kind === "approach"
    ? `${place.buildingName}は建物前までの案内です。`
    : place.approachRoomName ? `${place.approachRoomId}の入口まで。` : "";
export const normalizeSearch = (value: string) =>
  value.normalize("NFKC").replace(/[−–—]/g, "-").replace(/エレベーター?/g, "EV").trim().toLowerCase();

const byName = new Intl.Collator("ja", { numeric: true });

function indexPlace(place: Place) {
  const names = [place.name, ...place.aliases].map(normalizeSearch);
  const building = normalizeSearch(place.buildingName ?? "");
  const floor = normalizeSearch(place.floorLabel ?? "");
  return { place, names, building, floor, room: normalizeSearch(place.roomId ?? ""),
    text: [names[0], building, floor, ...names.slice(1)].join(" ") };
}

/** Names and aliases are immutable. Context is evaluated separately on every query. */
export class PlaceSearch {
  private readonly entries: ReturnType<typeof indexPlace>[];
  constructor(places: Place[]) {
    this.entries = places.map(indexPlace);
  }

  find(query: string, buildingId?: string, floorLevel?: number): Place[] {
    const terms = normalizeSearch(query).split(/\s+/).filter(Boolean);
    if (!terms.length) return [];
    const exact = terms.join(" ");
    const fields = terms.map(term => ({
      term, field: /^\d+号館$/.test(term) ? "building" : /^b?\d+f$/.test(term) ? "floor" : "text",
    } as const));
    const results: { place: Place; rank: number }[] = [];
    for (const entry of this.entries) {
      if (!fields.every(({ term, field }) => field === "text" ? entry.text.includes(term) : entry[field] === term)) continue;
      const { place } = entry;
      const match = entry.names.includes(exact) || terms.includes(entry.room);
      const rank = (match ? 0 : 8) + (place.buildingId === buildingId ? 0 : 4) +
        (place.floorLevel === floorLevel ? 0 : 2) + (place.nodeId ? 0 : 1);
      results.push({ place, rank });
    }
    results.sort((a, b) => a.rank - b.rank || byName.compare(a.place.name, b.place.name));
    return results.map(r => r.place);
  }
}

export function searchPlaces(places: Place[], query: string, buildingId?: string, floorLevel?: number) {
  return new PlaceSearch(places).find(query, buildingId, floorLevel);
}
