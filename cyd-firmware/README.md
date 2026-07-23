# CYD Firmware for RF Lab - Cheap Yellow Display

This firmware makes your Cheap Yellow Display (CYD - ESP32-2432S028, 2.8 inch touch) into a little radio tool that works with your HackRF and ESP32 setup. It is built for ham use on 2m and 70cm.

## What it shows on the small yellow screen

- **Top bar**: Current frequency and whether HackRF is connected. Shows your band like "2M 144-148" or "70CM CALL 446.0" and the exact MHz.
- **Middle window**: Simple spectrum bars. Green is weak, yellow is medium, red is strong. Also shows WiFi scan results when you tap WiFi.
- **Bottom buttons** (8 touch buttons in two rows):
  - Row 1: 2M (goes to 144-148 area), 70CM (420-450), 146.52 calling, 446.0 calling
  - Row 2: WiFi Scan, BLE Scan, Spectrum view, Clear

## What it does

**Works alone without HackRF:**
- Tap WiFi Scan - it scans nearby WiFi networks and shows name, signal in dBm, and channel. Strongest at top.
- Tap BLE Scan - scans Bluetooth Low Energy devices for 5 seconds and shows them.
- Spectrum bars move a little on their own to look alive when nothing is connected.

**When connected to HackRF through your computer:**
- The little board listens on the USB serial cable for simple text messages from your computer.
- If your computer sends `FREQ:146520000` it updates the top bar.
- If your computer sends `RSSI:-45,-60,-70,...` with 32 numbers, it draws those as the bars. So your HackRF can feed real signal levels and you see them on the tiny screen.
- When you press a frequency button like 146.52, it sends `SETFREQ:146520000` back to your computer, so your computer program can tell the HackRF to tune there.

No extra wiring. CYD already has the screen and touch built in.

## What you need

- Cheap Yellow Display board: ESP32-2432S028 (the 2.8 inch version). Other CYD sizes also work if you change rotation.
- USB cable for CYD
- Arduino IDE installed on your computer

## Arduino setup - step by step

**1. Add ESP32 boards:**
- Open Arduino IDE, go to File -> Preferences, add this to Additional Board Manager URLs:
  `https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json`
- Go to Tools -> Board -> Board Manager, search ESP32 and install.

**2. Install libraries:**
- Sketch -> Include Library -> Manage Libraries
- Search and install:
  - `TFT_eSPI` by Bodmer
  - `XPT2046_Touchscreen` by Paul Stoffregen
  - BLE library is built into ESP32

**3. Setup TFT_eSPI for CYD:**
This is the only tricky part.

- Go to your Documents -> Arduino -> libraries -> TFT_eSPI folder
- Open User_Setup_Select.h
- Comment out ALL the #include lines (put // in front)
- Uncomment the one for CYD: `#include <User_Setups/Setup70_ESP32_S2_2432S028.h>` or `#include <User_Setups/Setup70b_...>` depending on your library version
- If you don't have that file, use the generic ILI9341 setup:
  - Open User_Setup.h and set:
    ```
    #define ILI9341_DRIVER
    #define TFT_MOSI 13
    #define TFT_MISO 12
    #define TFT_SCLK 14
    #define TFT_CS 15
    #define TFT_DC 2
    #define TFT_RST -1
    #define TOUCH_CS 33
    ```

**4. Upload:**
- Plug in CYD
- In Arduino IDE: Tools -> Board -> ESP32 Dev Module (or ESP32-2432S028 if you see it)
- Tools -> Port -> pick the CYD port
- Click Upload
- If screen stays white, try pressing BOOT button on CYD while uploading, or flip Tools -> PSRAM Disabled.

## How to use after upload

1. Screen lights up black with top bar showing "2M CALL 146.520 MHz" and "CYD Solo"
2. Tap 2M, 70CM, 146.52, 446.0 to change frequency shown
3. Tap WiFi Scan - wait 3 seconds - see networks
4. Tap BLE Scan - wait 5 seconds - see Bluetooth devices
5. Tap Spectrum to go back to bars
6. Tap Clear to clean the view

## Using with HackRF

You need a small program on your computer that talks to both HackRF and the CYD.

Included in this folder is `hackrf_bridge.py` - a simple example. It does:
- Listens to CYD serial: if you tap 146.52 on CYD, it prints "SETFREQ" and you can make it tell HackRF to tune
- You can modify it to run `hackrf_sweep` or `hackrf_transfer` and send RSSI lines to CYD

Run it:
```
python3 hackrf_bridge.py --port /dev/ttyUSB0
```
Change port to whatever your CYD shows up as (on Windows COM3, COM4, etc.)

Safety: This bridge does NOT transmit by itself. It only receives unless you add transmit code and confirm you want to. Only transmit in ham bands you are allowed to use.

## 2m and 70cm tips for ham use

- 2m band in US: 144-148 MHz. Calling is 146.52. Many repeaters use offset: -600kHz.
- 70cm band in US: 420-450 MHz. Calling is 446.0. Offsets often +5MHz or -5MHz depending on area.
- This CYD firmware saves you from typing - just tap the preset and your HackRF can follow.

## Troubleshooting

- **White screen after upload**: Check backlight pin 21 HIGH, check TFT_eSPI setup file. Try Setup70.
- **Touch not working**: Calibrate. The map values in code `map(p.x, 3800,400...)` may need adjusting. Use the XPT2046 calibration example to get your numbers.
- **WiFi scan shows 0**: Make sure antenna not blocked, move closer to router.
- **Serial garbage**: Set Serial Monitor to 115200 baud.
- **HackRF not showing**: Make sure bridge python is running and port is right. CYD shows "CYD Solo" when alone, "HackRF OK" when getting data.

## What's in this folder

- `cyd-firmware-rf-lab.ino` - the main firmware, upload this
- `hackrf_bridge.py` - example Python bridge between CYD and HackRF
- `README.md` - this file

Enjoy - little yellow screen, big radio view.

Version 1.0 for RF Lab - focused on 2m and 70cm.
