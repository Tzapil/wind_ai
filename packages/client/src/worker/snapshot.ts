import type { WorldState } from '@poputnogo-vetra/core';

/** Sends only ships visible to the player while keeping the full world in the worker. */
export function snapshotForClient(state: WorldState): WorldState {
  const view = structuredClone(state);
  for (const agent of Object.values(view.agents)) {
    if (agent.lod === 'near') continue;
    delete view.agents[agent.id];
    delete view.captains[agent.captainId];
    delete view.ships[agent.shipId];
  }
  return view;
}
