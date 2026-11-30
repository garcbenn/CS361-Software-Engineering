
# Elevator Simulator

## Overview

This project is a web-based elevator simulator developed
for CS 361 In-Class Challenge 10.

The simulator uses fake motor and door controllers to
simulate elevator operations without requiring physical
hardware. The user interface communicates with the
controllers through their public APIs.

## Features

- Five-floor elevator simulation
- Animated elevator movement
- Animated opening and closing doors
- Floor selection and request queue
- Automatic and manual door controls
- Emergency stop and reset
- Door and motor movement interlock
- Real-time system status
- Activity logging
- Responsive user interface

## Project Structure

| File | Description |
|---|---|
| index.html | User interface structure |
| style.css | Visual styling and animations |
| elevator.js | Application logic and controller integration |
| lift-controller.js | Fake elevator motor controller |
| door-controller.js | Fake elevator door controller |
| README.md | Project documentation |

## Technologies Used

- HTML
- CSS
- JavaScript
- Git and GitHub
- GitHub Pages

## Running Locally

1. Open a terminal in the project directory.
2. Run `python -m http.server 8000`.
3. Open `http://localhost:8000` in a web browser.

## Testing

The following functionality was tested:

- Elevator movement between floors
- Multiple floor requests
- Duplicate request prevention
- Manual and automatic door operation
- Door movement interlock
- Emergency stop and recovery
- Current floor requests
- Responsive layout

## Known Limitations

The fake controllers simulate basic elevator operations.
Hardware faults and physical door obstructions are not
currently simulated.

