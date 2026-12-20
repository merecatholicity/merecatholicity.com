// Counts the stalls of a video that matter. A blip (a 'waiting' that is over within a moment) is
// not one: a count of every 'waiting' would drop a healthy film on a slow first second. A stall
// counts only when it LASTS: STALL_MS after a 'waiting' the video is still short of data and still
// meant to be playing. (Browser-free so a test can drive it.)
export const STALL_MS = 1200;

export interface StallWatchOptions {
    /** How many lasting stalls are put up with; the one after them is too slow. */
    allowed: number;
    /** Is the video still stuck, now? (Not enough data to play on, and not paused.) */
    stuck: () => boolean;
    /** The connection is too slow after all. */
    tooSlow: () => void;
    ms?: number;
    set?: (fn: () => void, ms: number) => number;
    clear?: (id: number) => void;
}

export class StallWatch {
    stalls = 0;
    private timer: number | undefined;
    private readonly o: StallWatchOptions;
    constructor(options: StallWatchOptions) { this.o = options; }

    /** The video fired 'waiting' (or 'stalled'). */
    waiting() {
        this.stop();
        this.timer = (this.o.set ?? setTimeout)(() => {
            this.timer = undefined;
            if (this.o.stuck() && ++this.stalls > this.o.allowed) this.o.tooSlow();
        }, this.o.ms ?? STALL_MS);
    }

    /** The video is playing again: whatever was pending was a blip. */
    playing() { this.stop(); }

    stop() {
        if (this.timer !== undefined) (this.o.clear ?? clearTimeout)(this.timer);
        this.timer = undefined;
    }
}
