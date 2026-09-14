export interface PdfFileChangeCallbacks {
  exists(): Promise<boolean>;
  reload(): void;
  missing(): void;
}

/**
 * Reconciles noisy file-system events after a short quiet period.
 *
 * PDF builders commonly replace their output with a rename, which may arrive
 * as delete/create instead of change. Checking the final path after the event
 * burst avoids reloading a missing file. Keep the rendered preview alive while
 * the output is absent: a build may take seconds or minutes before recreating it.
 */
export class PdfFileChangeCoordinator {
  private timer: NodeJS.Timeout | undefined;
  private generation = 0;
  private disposed = false;

  constructor(
    private readonly callbacks: PdfFileChangeCallbacks,
    private readonly delayMs = 200,
  ) {}

  public notify(): void {
    this.generation += 1;
    const generation = this.generation;

    if (this.timer) {
      clearTimeout(this.timer);
    }

    this.timer = setTimeout(() => {
      void this.reconcile(generation);
    }, this.delayMs);
  }

  private async reconcile(generation: number): Promise<void> {
    this.timer = undefined;

    let exists: boolean;
    try {
      exists = await this.callbacks.exists();
    } catch {
      exists = false;
    }

    if (this.disposed || generation !== this.generation) {
      return;
    }

    if (exists) {
      this.callbacks.reload();
    } else {
      this.callbacks.missing();
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.generation += 1;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }
}
