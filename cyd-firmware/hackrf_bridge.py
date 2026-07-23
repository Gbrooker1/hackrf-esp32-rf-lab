#!/usr/bin/env python3
"""
CYD <-> HackRF Bridge for RF Lab
- Reads CYD serial messages like SETFREQ:146520000
- Can send FREQ and RSSI to CYD to update its small screen
- Example shows how to feed fake sweep data or real hackrf_sweep data

Safety: RX only by default. No TX unless you add it and confirm license.

Usage:
  python3 hackrf_bridge.py --port /dev/ttyUSB0
  python3 hackrf_bridge.py --port COM3 --fake-sweep

On Linux, CYD often shows as /dev/ttyUSB0 or /dev/ttyACM0
On Windows, COM3, COM4, etc.

Requirements: pip install pyserial
Optional: hackrf tools in PATH for real sweeps
"""

import argparse
import sys
import time
import random
import serial

def parse_args():
    p = argparse.ArgumentParser(description="CYD HackRF Bridge")
    p.add_argument("--port", required=True, help="Serial port of CYD, e.g. /dev/ttyUSB0 or COM3")
    p.add_argument("--baud", default=115200, type=int)
    p.add_argument("--fake-sweep", action="store_true", help="Send fake RSSI to CYD for demo without HackRF")
    return p.parse_args()

def send_to_cyd(ser, msg):
    try:
        ser.write((msg + "\n").encode())
    except Exception as e:
        print(f"Serial write error: {e}")

def fake_sweep_generator(center_mhz):
    # Generate 32 RSSI values with a peak near center
    bins = 32
    vals = []
    for i in range(bins):
        base = -85 + random.randint(-5, 5)
        # add peak at center bin +-2
        if abs(i - bins//2) <= 2:
            base += random.randint(20, 35)
        # stronger if near ham calling channels
        vals.append(base)
    return vals

def main():
    args = parse_args()
    print(f"Opening CYD on {args.port} at {args.baud}")
    try:
        ser = serial.Serial(args.port, args.baud, timeout=1)
    except Exception as e:
        print(f"Could not open {args.port}: {e}")
        print("Check port name. On Windows use COM3. On Linux use /dev/ttyUSB0")
        sys.exit(1)

    time.sleep(2) # let CYD boot
    print("Connected. Listening for CYD button presses.")
    print("Press 2M/70CM buttons on CYD to change freq. Output: SETFREQ lines.")
    current_freq = 146520000

    send_to_cyd(ser, f"FREQ:{current_freq}")
    send_to_cyd(ser, "STATUS:connected")

    try:
        while True:
            # Read from CYD
            if ser.in_waiting:
                line = ser.readline().decode(errors='ignore').strip()
                if line:
                    print(f"CYD -> {line}")
                    if line.startswith("SETFREQ:"):
                        try:
                            f = int(line.split(":")[1])
                            current_freq = f
                            print(f"CYD wants freq {f/1e6:.3f} MHz")
                            # Here you would tell HackRF to tune
                            # Example: os.system(f"hackrf_transfer -f {f} ...")
                            # For safety we just acknowledge back
                            send_to_cyd(ser, f"FREQ:{f}")
                        except Exception as e:
                            print(f"Bad freq line: {e}")

            # Send RSSI to CYD (demo)
            if args.fake_sweep:
                rssi_vals = fake_sweep_generator(current_freq/1e6)
                # Convert to string like RSSI:-70,-65,...
                rssi_str = ",".join(str(v) for v in rssi_vals)
                send_to_cyd(ser, f"RSSI:{rssi_str}")
                time.sleep(0.3)
            else:
                # If you have real hackrf_sweep parsing, replace here
                # For now, send occasional heartbeat
                if int(time.time()) % 2 == 0:
                    send_to_cyd(ser, "STATUS:connected")
                time.sleep(0.1)

    except KeyboardInterrupt:
        print("\nExiting")
        ser.close()

if __name__ == "__main__":
    main()
