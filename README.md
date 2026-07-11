### Idea

> *"An end-to-end telemetry, remote control, and mission dashboard system built for an autonomous CubeSat planetary lander. It's part of the AASA project — last project of my first year on ICT Associate Degree— by Team Pink. This repo holds two things: the microcontroller firmware for real-time hardware actuation, and a responsive web-based command center. There's persistent SQLite logging for telemetry."*

The AAAD Lander project connects low-level embedded hardware controls with a modern web interface. It uses nRF24 2.4GHz radio transceivers to stream real-time sensor telemetry — distance measurements.

When commands hit the backend server, they get broadcast to the interactive web dashboard through WebSockets. They're also logged into a relational SQLite database for post-mission analysis and telemetry auditing.

### **Key Features**

***Real-Time Telemetry Dashboard***: A responsive web interface (index.html, ui.js, style.css) displaying live sensor readings, "mission" status, branded with official AASA and Team Pink logo.

<img src="./interface.png" width=75%>

***Wireless nRF24 Radio Link***: Bi-directional communication between the lander and the command station using low-latency nRF24 transceiver modules.

***Autonomous & Remote Actuation***: Arduino C++ firmware (ArduinoCode/) interfacing with:

***HC-SR04 Ultrasonic Sensors***: For real-time distance and altitude tracking during descent.

***Servo*** : For mechanical deployment and precision autonomous routines, including the automated vlag-plant (flag-planting) routine upon landing touchdown.

***Persistent Mission Logging***: Integrated Node.js backend server (server/) coupled with an SQLite database (db.js, identifier.sqlite) to continuously record mission events, command histories, and sensor data logs.

***WebSocket Networking*** : Low-latency bi-directional transport (network.js, aasa-client.js) syncing backend state changes with the client-side user interface instantly.

### **Structure**

*AAD_LANDER_VF*

- ArduinoCode       - C++ sketches and firmware for the lander and nRF24 transceiver nodes
- DB_AASA           - Database schema, migration scripts, and mission storage records
- server/            - Backend server routing and application logic
- aasa-client.js     - Client-side API wrapper and communication module
- db.js              - SQLite database configuration and query execution handlers
- identifier.sqlite  - SQLite database file for persistent telemetry and event logging
- index.html         -  Main web dashboard layout for the AASA Command Center
- main.js            - Core application entry point and event handling
- network.js         - WebSocket client/server networking and packet transport layer
- ui.js              - UI state management, telemetry rendering, and DOM manipulation
- style.css          - Custom styling and layout (featuring Team Pink aesthetics)
- AASA_logo.png      - Official AASA mission branding logo
- teampink.png       - Team Pink emblem
- package.json       - Node.js project configuration and dependencies
- package-lock.json  - Dependency version lockfile

### **DISCLAIMER**

I built this project myself, with some help from AI tools like Junie and Gemini, but also with help of my professors and classmates. AI tools mostly helped me clean up the structure, polish a few ideas, and make the code run better — keeping it in line with what's standard these days. But the design choices, the actual implementation, and the final result - that's all mine.
