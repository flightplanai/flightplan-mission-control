export interface OfficeAgent {
  id: string;
  name: string;
  project_ids?: string[];
  status?: string;
}

export interface OfficeProject {
  id: string;
  name: string;
}

export interface OfficeRoom<TAgent extends OfficeAgent = OfficeAgent> {
  projectId: string;
  projectName: string;
  agents: TAgent[];
}

export const UNASSIGNED_ROOM_ID = "unassigned";
export const UNASSIGNED_ROOM_NAME = "General floor";

export function groupAgentsIntoRooms<TAgent extends OfficeAgent>(
  agents: TAgent[],
  projects: OfficeProject[],
): OfficeRoom<TAgent>[] {
  const projectNames = new Map<string, string>();
  for (const project of projects) {
    projectNames.set(project.id, project.name);
  }

  const rooms = new Map<string, OfficeRoom<TAgent>>();

  for (const agent of agents) {
    const candidates = (agent.project_ids ?? []).filter(Boolean).slice();
    candidates.sort((a, b) => {
      const nameA = projectNames.get(a) ?? a;
      const nameB = projectNames.get(b) ?? b;
      const cmp = nameA.localeCompare(nameB);
      return cmp !== 0 ? cmp : a.localeCompare(b);
    });

    const projectId = candidates.length > 0 ? candidates[0] : UNASSIGNED_ROOM_ID;
    const projectName =
      candidates.length > 0
        ? (projectNames.get(projectId) ?? projectId)
        : UNASSIGNED_ROOM_NAME;

    const existing = rooms.get(projectId);
    if (existing) {
      existing.agents.push(agent);
    } else {
      rooms.set(projectId, { projectId, projectName, agents: [agent] });
    }
  }

  const result = Array.from(rooms.values()).filter((room) => room.agents.length > 0);
  for (const room of result) {
    room.agents.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }
  result.sort(
    (a, b) =>
      a.projectName.localeCompare(b.projectName) || a.projectId.localeCompare(b.projectId),
  );
  return result;
}
