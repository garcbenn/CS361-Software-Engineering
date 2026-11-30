
import { ElevatorMotorController } from "./lift-controller.js";
import { ElevatorDoorController } from "./door-controller.js";

// ==============================
// Initialize Controllers
// ==============================

const motor = new ElevatorMotorController();
const door = new ElevatorDoorController();

const requestQueue = [];

let processing = false;
let activeRequest = null;
let autoCloseTimer = null;
let lastFloor = motor.getCurrentFloor();
let generation = 0;

const config = motor.getConfig();

const floorButtons = document.querySelectorAll(".floor-button");
const floors = document.querySelectorAll(".floor");

// ==============================
// Helper Functions
// ==============================

function getElement(id) {
    return document.getElementById(id);
}

function floorLabel(floor) {
    if (floor === null) return "None";
    return floor === 0 ? "G" : String(floor);
}

function formatState(state) {
    return state
        .replaceAll("_", " ")
        .replace(/\b\w/g, letter => letter.toUpperCase());
}

function log(message) {
    const entry = document.createElement("p");

    const time = new Date().toLocaleTimeString();

    entry.textContent = `[${time}] ${message}`;

    const activityLog = getElement("activity-log");

    activityLog.appendChild(entry);

    while (activityLog.children.length > 100) {
        activityLog.firstElementChild.remove();
    }

    activityLog.scrollTop = activityLog.scrollHeight;
}

function clearAutoClose() {
    clearTimeout(autoCloseTimer);
    autoCloseTimer = null;
}

function scheduleAutoClose() {
    clearAutoClose();

    autoCloseTimer = setTimeout(async () => {
        if (
            motor.getMotion() === "stopped" &&
            motor.getState().mode === "normal" &&
            door.isOpen()
        ) {
            try {
                log("Automatically closing doors.");
                await door.close();
            } catch (error) {
                handleError(error);
            }
        }
    }, 5000);
}

function handleError(error) {
    if (
        error.code === "SUPERSEDED" ||
        error.code === "interrupted" ||
        error.name === "AbortError"
    ) {
        return;
    }

    log(`Error: ${error.message}`);
    console.error(error);
}

// ==============================
// Update Motor Display
// ==============================

function updateMotorDisplay(state) {
    if (state.currentFloor !== null) {
        lastFloor = state.currentFloor;
    }

    getElement("current-floor").textContent =
        floorLabel(lastFloor);

    const directions = {
        stopped: "—",
        moving_up: "↑",
        moving_down: "↓"
    };

    getElement("direction-indicator").textContent =
        directions[state.motion];

    getElement("operating-mode").textContent =
        formatState(state.mode);

    getElement("motor-status").textContent =
        formatState(state.motion);

    getElement("destination-floor").textContent =
        floorLabel(state.destinationFloor);

    getElement("position").textContent =
        `${state.positionMeters.toFixed(2)} m`;

    getElement("speed").textContent =
        `${state.speedMetersPerSec.toFixed(2)} m/s`;

    getElement("brake-status").textContent =
        state.brakeEngaged ? "Engaged" : "Released";

    // Move elevator car inside the building view.

    const maxHeight = Math.max(
        ...Object.values(config.floorHeightsMeters)
    );

    const carPosition =
        (state.positionMeters / maxHeight) * 80;

    getElement("elevator-car").style.bottom =
        `${carPosition}%`;

    floors.forEach(floor => {
        floor.classList.toggle(
            "active",
            Number(floor.dataset.floor) === state.currentFloor
        );
    });

    updateControls();
}

// ==============================
// Update Door Display
// ==============================

function updateDoorDisplay(status) {
    getElement("door-status").textContent =
        formatState(status.state);

    getElement("door-percent").textContent =
        `${Math.round(status.percentOpen)}%`;

    getElement("left-door").style.transform =
        `translateX(-${status.percentOpen}%)`;

    getElement("right-door").style.transform =
        `translateX(${status.percentOpen}%)`;

    updateControls();
}

// ==============================
// Update Buttons and Queue
// ==============================

function updateControls() {
    const state = motor.getState();

    const emergency =
        state.mode === "emergency_stopped";

    const normal = state.mode === "normal";

    const moving = state.motion !== "stopped";

    const atFloor = state.currentFloor !== null;

    floorButtons.forEach(button => {
        const floor = Number(button.dataset.floor);

        button.disabled = !normal;

        button.classList.toggle(
            "active",
            floor === state.currentFloor
        );

        button.classList.toggle(
            "requested",
            requestQueue.includes(floor) ||
            activeRequest === floor
        );
    });

    getElement("open-door").disabled =
        !normal || moving || !atFloor || processing;

    getElement("close-door").disabled =
        !normal || moving || processing;

    getElement("emergency-stop").disabled =
        emergency;

    getElement("reset-emergency").disabled =
        !emergency;

    document.querySelector(".floor-display")
        .classList.toggle("emergency", emergency);

    getElement("request-queue").textContent =
        requestQueue.length > 0
            ? requestQueue.map(floorLabel).join(" → ")
            : "None";
}

// ==============================
// Floor Request Management
// ==============================

function requestFloor(floor) {
    if (motor.getState().mode !== "normal") {
        return;
    }

    if (
        requestQueue.includes(floor) ||
        activeRequest === floor
    ) {
        return;
    }

    requestQueue.push(floor);

    log(`Floor ${floorLabel(floor)} requested.`);

    updateControls();

    processQueue();
}

async function processQueue() {
    if (
        processing ||
        requestQueue.length === 0 ||
        motor.getState().mode !== "normal"
    ) {
        return;
    }

    processing = true;

    const operation = generation;

    const cancelled = () =>
        operation !== generation ||
        motor.getState().mode !== "normal";

    updateControls();

    try {
        while (requestQueue.length > 0 && !cancelled()) {
            activeRequest = requestQueue.shift();

            const destination = activeRequest;

            clearAutoClose();
            updateControls();

            // Close doors before moving.

            if (!door.isClosed()) {
                log("Closing doors before movement.");
                await door.close();
            }

            if (cancelled()) break;

            // Verify the door interlock.

            if (!door.isClosed()) {
                throw new Error("Doors must be closed.");
            }

            // Move elevator to the requested floor.

            if (motor.getCurrentFloor() !== destination) {
                log(`Moving to floor ${floorLabel(destination)}.`);

                await motor.goToFloor(destination);
            }

            if (cancelled()) break;

            // Open doors after arrival.

            if (
                motor.getMotion() === "stopped" &&
                motor.getCurrentFloor() === destination
            ) {
                log("Opening doors.");

                await door.open();

                if (cancelled()) break;

                // Keep doors open for five seconds
                // before serving the next request.

                if (requestQueue.length > 0) {
                    await new Promise(resolve =>
                        setTimeout(resolve, 5000)
                    );
                }
            }

            activeRequest = null;
            updateControls();
        }

    } catch (error) {
        handleError(error);

        requestQueue.length = 0;

    } finally {
        processing = false;
        activeRequest = null;

        updateControls();

        if (
            motor.getState().mode === "normal" &&
            door.isOpen()
        ) {
            scheduleAutoClose();
        }

        if (requestQueue.length > 0) {
            processQueue();
        }
    }
}

// ==============================
// Floor Button Events
// ==============================

floorButtons.forEach(button => {
    button.addEventListener("click", () => {
        requestFloor(Number(button.dataset.floor));
    });
});

// ==============================
// Manual Door Controls
// ==============================

getElement("open-door").addEventListener("click", async () => {
    if (
        processing ||
        motor.getMotion() !== "stopped" ||
        motor.getCurrentFloor() === null ||
        motor.getState().mode !== "normal"
    ) {
        return;
    }

    clearAutoClose();

    try {
        log("Manual door open requested.");

        await door.open();

        if (
            !processing &&
            motor.getState().mode === "normal"
        ) {
            scheduleAutoClose();
        }

    } catch (error) {
        handleError(error);
    }
});

getElement("close-door").addEventListener("click", async () => {
    if (
        processing ||
        motor.getMotion() !== "stopped" ||
        motor.getState().mode !== "normal"
    ) {
        return;
    }

    clearAutoClose();

    try {
        log("Manual door close requested.");

        await door.close();

    } catch (error) {
        handleError(error);
    }
});

// ==============================
// Emergency Controls
// ==============================

getElement("emergency-stop").addEventListener("click", async () => {
    generation++;

    clearAutoClose();

    requestQueue.length = 0;
    activeRequest = null;

    try {
        await motor.emergencyStop();

        log("EMERGENCY STOP ACTIVATED.");

    } catch (error) {
        handleError(error);
    }

    updateControls();
});

getElement("reset-emergency").addEventListener("click", async () => {
    try {
        await motor.resetEmergencyStop();

        log("Emergency stop reset.");

        if (door.isOpen()) {
            scheduleAutoClose();
        }

    } catch (error) {
        handleError(error);
    }

    updateControls();
});

// ==============================
// Controller Event Listeners
// ==============================

motor.on("stateChanged", updateMotorDisplay);

motor.on("floorPassed", ({ floor }) => {
    lastFloor = floor;

    log(`Passed floor ${floorLabel(floor)}.`);
});

motor.on("arrived", ({ floor }) => {
    log(`Arrived at floor ${floorLabel(floor)}.`);
});

motor.on("faultRaised", ({ fault }) => {
    log(`Motor fault: ${fault.message}`);
});

door.onChange(updateDoorDisplay);

// ==============================
// Initialize Interface
// ==============================

updateMotorDisplay(motor.getState());
updateDoorDisplay(door.getStatus());
updateControls();

log("Elevator ready for operation.");
