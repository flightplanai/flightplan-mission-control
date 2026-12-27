import { describe, expect, it } from "vitest";
import { groupAgentsIntoRooms } from "./office";

const projects = [
  { id: "p-beta", name: "Beta" },
  { id: "p-alpha", name: "Alpha" },
];

describe("groupAgentsIntoRooms", () => {
  it("places every agent in exactly one room and sorts rooms by project name", () => {
    const agents = [
      { id: "a1", name: "Zed", project_ids: ["p-beta", "p-alpha"] },
      { id: "a2", name: "Ada", project_ids: ["p-beta"] },
      { id: "a3", name: "Bo" },
      { id: "a4", name: "Cy", project_ids: [] },
      { id: "a5", name: "Eve", project_ids: ["p-alpha"] },
    ];

    const rooms = groupAgentsIntoRooms(agents, projects);
    const placed = rooms.flatMap((room) => room.agents.map((a) => a.id));
    expect(placed.slice().sort()).toEqual(["a1", "a2", "a3", "a4", "a5"]);
    expect(new Set(placed).size).toBe(agents.length);

    expect(rooms.map((r) => r.projectName)).toEqual(["Alpha", "Beta", "General floor"]);
    const alphaRoom = rooms.find((r) => r.projectId === "p-alpha")!;
    expect(alphaRoom.agents.map((a) => a.id).sort()).toEqual(["a1", "a5"]);
    const general = rooms.find((r) => r.projectId === "unassigned")!;
    expect(general.projectName).toBe("General floor");
    expect(general.agents.map((a) => a.id).sort()).toEqual(["a3", "a4"]);
  });

  it("is deterministic regardless of input order and omits empty rooms", () => {
    const agents = [
      { id: "a1", name: "Ada", project_ids: ["p-beta"] },
      { id: "a2", name: "Bo", project_ids: ["p-alpha", "p-beta"] },
    ];
    const forward = groupAgentsIntoRooms(agents, projects);
    const reverse = groupAgentsIntoRooms(agents.slice().reverse(), projects);
    expect(reverse).toEqual(forward);
    expect(groupAgentsIntoRooms([], projects)).toEqual([]);
    expect(forward.some((r) => r.projectId === "unassigned")).toBe(false);
  });
});
