import type { Place } from "../types/campus";

/** Let a footprint with no floor plan offer its outdoor destinations without changing the current view. */
export class ApproachPicker {
  private dialog = document.getElementById("approach-dialog") as HTMLDialogElement;
  private choices = new Map<string, Place[]>();

  constructor(places: Place[], private select: (place: Place) => void) {
    for (const place of places) {
      if (place.kind !== "approach") continue;
      const group = this.choices.get(place.approachFor) ?? [];
      group.push(place);
      this.choices.set(place.approachFor, group);
    }
    this.dialog.addEventListener("keydown", event => {
      if (event.key === "Escape") event.stopPropagation();
    });
  }

  has(buildingId: string) { return this.choices.has(buildingId); }

  open(buildingId: string) {
    const choices = this.choices.get(buildingId);
    if (!choices) return;
    if (choices.length === 1) return this.select(choices[0]);
    const list = this.dialog.querySelector("#approach-options")!;
    list.replaceChildren(...choices.map(place => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ui-button";
      button.textContent = place.name;
      button.addEventListener("click", () => {
        this.dialog.close();
        this.select(place);
      });
      return button;
    }));
    this.dialog.showModal();
  }
}
