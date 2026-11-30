
export class ElevatorMotorController {
    constructor() {
        this.config = Object.freeze({
            floors: Object.freeze([0, 1, 2, 3, 4]),
            floorHeightsMeters: Object.freeze({
                0: 0,
                1: 3,
                2: 6,
                3: 9,
                4: 12
            }),
            maxSpeedMetersPerSec: 2,
            maxAccelMetersPerSec2: 1,
            maxEmergencyDecelMetersPerSec2: 4
        });

        this.state = {
            motion: "stopped",
            mode: "normal",
            currentFloor: 0,
            destinationFloor: null,
            positionMeters: 0,
            speedMetersPerSec: 0,
            brakeEngaged: true,
            activeFaults: [],
            timestampMs: Date.now()
        };

        this.listeners = new Map();
        this.timer = null;
        this.pending = null;
        this.stopping = null;
    }

    // ---- State queries ----

    getState() {
        return Object.freeze({
            ...this.state,
            activeFaults: Object.freeze(
                this.state.activeFaults.map(f => Object.freeze({...f}))
            ),
            timestampMs: Date.now()
        });
    }

    getMotion() {
        return this.state.motion;
    }

    getDestinationFloor() {
        return this.state.destinationFloor;
    }

    getCurrentFloor() {
        return this.state.currentFloor;
    }

    getConfig() {
        return this.config;
    }

    // ---- Internal helpers ----

    _error(code, message) {
        const error = new Error(message);
        error.code = code;
        return error;
    }

    _emit(event, payload) {
        const listeners = this.listeners.get(event);

        if (listeners) {
            for (const listener of [...listeners]) {
                try {
                    listener(payload);
                } catch (error) {
                    console.error(error);
                }
            }
        }
    }

    _update() {
        this.state.timestampMs = Date.now();
        this._emit("stateChanged", this.getState());
    }

    _updatePosition(position) {
        const previous = this.state.positionMeters;
        this.state.positionMeters = position;

        this.state.currentFloor =
            this.config.floors.find(floor =>
                Math.abs(
                    this.config.floorHeightsMeters[floor] - position
                ) < 0.000001
            ) ?? null;

        const floors = position >= previous
            ? this.config.floors
            : [...this.config.floors].reverse();

        for (const floor of floors) {
            const height = this.config.floorHeightsMeters[floor];

            if (
                (previous < height && position >= height) ||
                (previous > height && position <= height)
            ) {
                this._emit("floorPassed", { floor });
            }
        }
    }

    _finishStop() {
        clearInterval(this.timer);
        this.timer = null;

        this.state.motion = "stopped";
        this.state.speedMetersPerSec = 0;
        this.state.destinationFloor = null;
        this.state.brakeEngaged = true;

        this._update();
    }

    _interrupt(code) {
        if (this.pending) {
            const pending = this.pending;
            this.pending = null;

            pending.cleanup();
            pending.reject(
                this._error(code, "Elevator movement interrupted.")
            );
        }
    }

    // ---- Movement control ----

    async goToFloor(floor, options = {}) {
        if (!this.config.floors.includes(floor)) {
            throw this._error("invalid_floor", "Invalid floor.");
        }

        if (this.state.mode === "fault") {
            throw this._error("faulted", "Controller has a fault.");
        }

        if (!["normal", "maintenance"].includes(this.state.mode)) {
            throw this._error("invalid_mode", "Movement is not allowed.");
        }

        if (this.state.motion !== "stopped" || this.stopping) {
            throw this._error("already_moving", "Elevator is moving.");
        }

        if (options.signal?.aborted) {
            throw this._error("aborted", "Movement aborted.");
        }

        if (this.state.currentFloor === floor) {
            return;
        }

        const target = this.config.floorHeightsMeters[floor];

        const direction =
            target > this.state.positionMeters ? 1 : -1;

        const limit = this.state.mode === "maintenance"
            ? 0.5
            : this.config.maxSpeedMetersPerSec;

        const requested = options.maxSpeedMetersPerSec;

        const maxSpeed = Number.isFinite(requested) && requested > 0
            ? Math.min(requested, limit)
            : limit;

        const acceleration = this.config.maxAccelMetersPerSec2;
        const dt = 0.05;

        this.state.destinationFloor = floor;
        this.state.motion =
            direction === 1 ? "moving_up" : "moving_down";
        this.state.brakeEngaged = false;

        return new Promise((resolve, reject) => {
            const abort = () => {
                this._controlledStop("aborted");
            };

            const cleanup = () => {
                options.signal?.removeEventListener("abort", abort);
            };

            this.pending = { resolve, reject, cleanup };

            options.signal?.addEventListener("abort", abort, {
                once: true
            });

            this.timer = setInterval(() => {
                const distance = Math.abs(
                    target - this.state.positionMeters
                );

                const speed = Math.abs(
                    this.state.speedMetersPerSec
                );

                const nextSpeed = Math.min(
                    maxSpeed,
                    speed + acceleration * dt,
                    Math.sqrt(2 * acceleration * distance)
                );

                const step = nextSpeed * dt;

                if (step >= distance) {
                    this._updatePosition(target);

                    const pending = this.pending;
                    this.pending = null;

                    pending.cleanup();
                    this._finishStop();

                    this._emit("arrived", { floor });
                    pending.resolve();
                    return;
                }

                this.state.speedMetersPerSec =
                    direction * nextSpeed;

                this._updatePosition(
                    this.state.positionMeters + direction * step
                );

                this._update();
            }, 50);

            this._update();
        });
    }

    async _controlledStop(code) {
        if (this.stopping) {
            return this.stopping.promise;
        }

        if (this.state.motion === "stopped") {
            return;
        }

        clearInterval(this.timer);
        this._interrupt(code);

        const direction =
            this.state.motion === "moving_up" ? 1 : -1;

        let resolveStop;

        const promise = new Promise(resolve => {
            resolveStop = resolve;
        });

        this.stopping = { promise, resolve: resolveStop };

        this.timer = setInterval(() => {
            const speed = Math.abs(this.state.speedMetersPerSec);

            const nextSpeed = Math.max(
                0,
                speed - this.config.maxAccelMetersPerSec2 * 0.05
            );

            const position = Math.max(
                0,
                Math.min(
                    12,
                    this.state.positionMeters +
                    direction * (speed + nextSpeed) / 2 * 0.05
                )
            );

            this.state.speedMetersPerSec = direction * nextSpeed;
            this._updatePosition(position);

            if (nextSpeed === 0 || position === 0 || position === 12) {
                const stopping = this.stopping;
                this.stopping = null;
                this._finishStop();
                stopping.resolve();
            } else {
                this._update();
            }
        }, 50);

        return promise;
    }

    async stop() {
        return this._controlledStop("interrupted");
    }

    async emergencyStop() {
        const alreadyStopped =
            this.state.mode === "emergency_stopped";

        this._interrupt("interrupted");

        const stopping = this.stopping;
        this.stopping = null;

        this.state.mode = "emergency_stopped";
        this._finishStop();

        stopping?.resolve();

        if (!alreadyStopped) {
            this._emit("emergencyStopped", {
                reason: "command"
            });
        }
    }

    async resetEmergencyStop() {
        if (
            this.state.mode !== "emergency_stopped" ||
            this.state.activeFaults.length > 0
        ) {
            throw this._error(
                "invalid_mode",
                "Emergency stop cannot be reset."
            );
        }

        this.state.mode = "normal";
        this._update();
    }

    async clearFault() {
        if (this.state.activeFaults.length > 0) {
            throw this._error(
                "faulted",
                "An active fault remains."
            );
        }

        if (this.state.mode === "fault") {
            this.state.mode = "normal";
            this._update();
        }
    }

    async setMode(mode) {
        if (
            this.state.motion !== "stopped" ||
            !["normal", "maintenance"].includes(mode) ||
            !["normal", "maintenance"].includes(this.state.mode)
        ) {
            throw this._error(
                "invalid_mode",
                "Cannot change operating mode."
            );
        }

        this.state.mode = mode;
        this._update();
    }

    // ---- Events ----

    on(event, listener) {
        if (!this.listeners.has(event)) {
            this.listeners.set(event, new Set());
        }

        this.listeners.get(event).add(listener);

        return () => {
            this.listeners.get(event)?.delete(listener);
        };
    }

    waitForMotion(motion, options = {}) {
        if (this.state.motion === motion) {
            return Promise.resolve(this.getState());
        }

        return new Promise((resolve, reject) => {
            let timeout;

            const unsubscribe = this.on("stateChanged", state => {
                if (state.motion === motion) {
                    clearTimeout(timeout);
                    unsubscribe();
                    resolve(state);
                }
            });

            if (options.timeoutMs !== undefined) {
                timeout = setTimeout(() => {
                    unsubscribe();

                    reject(
                        this._error("timeout", "Motion wait timed out.")
                    );
                }, options.timeoutMs);
            }
        });
    }
}
