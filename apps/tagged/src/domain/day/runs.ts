import { type RunDeps, readRunning, runningStepTabIds } from '../project/run';

export interface UnfinishedRun {
  /** What the person calls it: “Push to production”. */
  name: string;
  /** Its workspace, when it has one: End of day does not leave that one. */
  workspaceId?: string;
  tabIds: number[];
}

/** The open tabs of the steps that are going (`tags-bazv`): End of day leaves them open. */
export async function unfinishedRunTabs(
  deps: Pick<RunDeps, 'api' | 'db' | 'sites' | 'isPrivate'>
): Promise<UnfinishedRun[]> {
  const running = await readRunning(deps.db, deps.isPrivate);
  if (!running) return [];
  const { id, name } = running.workspace;
  return [{ name, workspaceId: id, tabIds: [...(await runningStepTabIds(deps))] }];
}
