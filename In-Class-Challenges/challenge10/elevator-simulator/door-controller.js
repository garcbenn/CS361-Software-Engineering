
export class ElevatorDoorController {
    constructor() {
        this.state = "closed";
        this.percentOpen = 0;
        this.listeners = new Set();
        this.timer = null;
        this.pending = null;
    }

    // ---- State queries ----

    getState() {
        return this.state;
    }

    getPercentOpen() {
        return this.percentOpen;
    }

    getPercentClosed() {
        return 100 - this.percentOpen;
    }

    getStatus() {
        return {
            state: this.state,
            percentOpen: this.percentOpen
        };
    }

    isOpen() {
        return this.state === "open";
    }

    isClosed() {
        return this.state === "closed";
    }

    isMoving() {
        return (
            this.state === "opening" ||
            this.state === "closing"
        );
    }

    // ---- Internal helpers ----

    _error(code, message) {
        const error = new Error(message);
        error.code = code;
        return error;
    }

    _notify() {
        for (const listener of [...this.listeners]) {
            try {
                listener(this.getStatus());
            } catch (error) {
                console.error(error);
            }
        }
    }

    _supersede() {
        clearInterval(this.timer);
        this.timer = null;

        if (this.pending) {
            this.pending.reject(
                this._error(
                    "SUPERSEDED",
                    "Door command replaced."
                )
            );

            this.pending = null;
        }
    }

    _waitForCommand(promise, signal) {
        if (!signal) {
            return promise;
        }

        return new Promise((resolve, reject) => {
            const abort = () => {
                reject(
                    new DOMException(
                        "Door wait aborted.",
                        "AbortError"
                    )
                );
            };

            if (signal.aborted) {
                abort();
            } else {
                signal.addEventListener("abort", abort, {
                    once: true
                });
            }

            promise.then(
                result => {
                    signal.removeEventListener("abort", abort);
                    resolve(result);
                },
                error => {
                    signal.removeEventListener("abort", abort);
                    reject(error);
                }
            );
        });
    }

    _move(target, options = {}) {
        const finalState = target === 100
            ? "open"
            : "closed";

        const movingState = target === 100
            ? "opening"
            : "closing";

        if (this.state === finalState) {
            return Promise.resolve();
        }

        if (this.state === movingState && this.pending) {
            return this._waitForCommand(
                this.pending.promise,
                options.signal
            );
        }

        this._supersede();

        this.state = movingState;

        let resolveCommand;
        let rejectCommand;

        const promise = new Promise((resolve, reject) => {
            resolveCommand = resolve;
            rejectCommand = reject;
        });

        this.pending = {
            promise,
            resolve: resolveCommand,
            reject: rejectCommand
        };

        const direction = target === 100 ? 1 : -1;

        this.timer = setInterval(() => {
            this.percentOpen += direction * 2.5;

            this.percentOpen = Math.max(
                0,
                Math.min(100, this.percentOpen)
            );

            if (this.percentOpen === target) {
                clearInterval(this.timer);
                this.timer = null;

                this.state = finalState;

                const pending = this.pending;
                this.pending = null;

                pending.resolve();
            }

            this._notify();

        }, 50);

        this._notify();

        return this._waitForCommand(
            promise,
            options.signal
        );
    }

    // ---- Door control ----

    async open(options = {}) {
        return this._move(100, options);
    }

    async close(options = {}) {
        return this._move(0, options);
    }

    // ---- Observation ----

    onChange(listener) {
        this.listeners.add(listener);

        return () => {
            this.listeners.delete(listener);
        };
    }
}
