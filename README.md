# HackRF + ESP32 RF Lab - 2m and 70cm Ham Edition

This repo has your combined RF lab built for your ham license (2m 144-148 MHz and 70cm 420-450 MHz).

## What's inside

- **web-lab/** - The RF Lab dashboard with waterfall, spectrum, and controls for HackRF and ESP32
  - `dist/` - ready to host static build
  - `src/` - source for the dashboard
- **cyd-firmware/** - Cheap Yellow Display code
  - Big touch buttons for 2m, 70cm, 146.52 and 446.0
  - WiFi scan, BLE scan, signal bars
  - Works standalone or as remote display for HackRF via bridge script
- **manual/** - Full user manual with yellow display chapter

## Quick start

1. Open web-lab/dist/index.html in your browser, or host it locally
2. For hardware, follow the setup notes in the Manual
3. For CYD, open cyd-firmware/cyd-firmware-rf-lab.ino in Arduino IDE and upload to your yellow display

Safety: Transmit only on frequencies you are licensed for. Receive is always okay.

Built with Hatch.
