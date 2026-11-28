import { showAlert } from "../ui/app/appAlert";

// The backend refuses owner actions that would disturb a player's running game (tests, layout and module
// changes) with GAME_IN_PROGRESS. The owner is asked; if they go ahead, the request is repeated with
// ?force=true and the backend ends the player's game first.

let asking: Promise<boolean> | null = null;

/** Asks once, even if several requests hit a running game at the same time (e.g. quick taps). */
function confirmEndPlayerGame(message: string): Promise<boolean> {
  asking ??= new Promise<boolean>((resolve) => {
    showAlert("A player is in a game", message, [
      { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
      { text: "End their game", style: "destructive", onPress: () => resolve(true) },
    ]);
  }).finally(() => {
    asking = null;
  });
  return asking;
}

export class CancelledByOwner extends Error {
  constructor() {
    super("Not done: a player's game is still running on this arena.");
    this.name = "CancelledByOwner";
  }
}

const isGameInProgress = (e: any) => e?.response?.status === 409 && e?.response?.data?.code === "GAME_IN_PROGRESS";

/** Runs `request`; if a player's game is in the way, asks the owner and, if they agree, runs it again forced. */
export async function withGameCheck<T>(request: (force: boolean) => Promise<T>): Promise<T> {
  try {
    return await request(false);
  } catch (e) {
    if (!isGameInProgress(e)) throw e;
    const message = (e as any).response.data.message as string;
    if (!(await confirmEndPlayerGame(message))) throw new CancelledByOwner();
    return request(true);
  }
}

/** Axios config for a request the owner confirmed. */
export const forceParams = (force: boolean) => (force ? { params: { force: true } } : undefined);
