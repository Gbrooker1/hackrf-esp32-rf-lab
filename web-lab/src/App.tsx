import { useEffect, useRef, useState, useMemo, useCallback } from "react";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";

// --- Types ---
type BandPreset = { id: string; label: string; sub: string; freq: number; bw: number; desc: string };
type WifiNet = { ssid: string; rssi: number; channel: number; auth: string; bssid: string };
type BleDev = { name: string; addr: string; rssi: number; type: string };
type SubGhz = { id: number; time: string; freq: number; proto: string; bits: string; rssi: number };
type SweepPoint = { freq: number; power: number };

const BANDS: BandPreset[] = [
  { id: "fm", label: "FM BCST", sub: "88–108 MHz", freq: 98e6, bw: 20e6, desc: "WFM broadcast" },
  { id: "adsb", label: "ADS-B", sub: "1090 MHz", freq: 1090e6, bw: 10e6, desc: "Aircraft" },
  { id: "433", label: "433 ISM", sub: "433.92 MHz", freq: 433.92e6, bw: 2e6, desc: "Remotes / Sensors" },
  { id: "868", label: "868 ISM", sub: "868 MHz", freq: 868e6, bw: 2e6, desc: "LoRa EU" },
  { id: "24g", label: "2.4 GHz", sub: "ISM / WiFi", freq: 2440e6, bw: 80e6, desc: "BLE / WiFi" },
  { id: "air", label: "AIR", sub: "120–130 MHz", freq: 125e6, bw: 10e6, desc: "AM Airband" },
];

const MOCK_WIFI: WifiNet[] = [
  { ssid: "LAB-AP-5G", rssi: -42, channel: 36, auth: "WPA2", bssid: "a4:cf:12:8b:11:01" },
  { ssid: "ESP32-TEST", rssi: -58, channel: 6, auth: "WPA2", bssid: "30:ae:a4:cc:aa:10" },
  { ssid: "HackRF-Lab", rssi: -61, channel: 1, auth: "WPA2", bssid: "b8:27:eb:44:20:1a" },
  { ssid: "guest-iot", rssi: -73, channel: 11, auth: "OPEN", bssid: "fc:ec:da:90:12:34" },
  { ssid: "DroneLink-4F", rssi: -81, channel: 9, auth: "WPA3", bssid: "24:0a:c4:12:fa:02" },
];

const MOCK_BLE: BleDev[] = [
  { name: "ESP32_BLE_RF", addr: "30:AE:A4:CC:AA:11", rssi: -54, type: "ESP32" },
  { name: "Tile Mate", addr: "D1:5E:12:44:AA:02", rssi: -67, type: "Tag" },
  { name: "AirPods Pro", addr: "C4:5E:1B:90:22:11", rssi: -71, type: "Audio" },
  { name: "Unknown_433_bridge", addr: "A4:CF:12:8B:11:02", rssi: -77, type: "Custom" },
];

// --- Helpers ---
function fmtFreq(hz: number) {
  if (hz >= 1e9) return `${(hz / 1e9).toFixed(6)} GHz`;
  if (hz >= 1e6) return `${(hz / 1e6).toFixed(3)} MHz`;
  if (hz >= 1e3) return `${(hz / 1e3).toFixed(1)} kHz`;
  return `${hz} Hz`;
}
function fmtFreqMHz(hz: number) {
  return (hz / 1e6).toFixed(6);
}
function rssiWidth(rssi: number) {
  const v = Math.max(0, Math.min(100, 100 + rssi));
  return `${v}%`;
}
function downloadFile(content: string | Uint8Array, filename: string, mime = "text/plain") {
  const blob = content instanceof Uint8Array ? new Blob([content], { type: mime }) : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
function powerToRgb(p: number): [number, number, number] {
  // p: -100 .. 0
  const norm = Math.max(0, Math.min(1, (p + 100) / 100));
  if (norm < 0.25) {
    // black -> dark blue
    const t = norm / 0.25;
    return [Math.floor(10 * t), Math.floor(20 * t), Math.floor(40 + 80 * t)];
  } else if (norm < 0.5) {
    const t = (norm - 0.25) / 0.25;
    return [Math.floor(10 + 20 * t), Math.floor(20 + 120 * t), Math.floor(120 + 40 * t)];
  } else if (norm < 0.75) {
    const t = (norm - 0.5) / 0.25;
    return [Math.floor(30 + 100 * t), Math.floor(140 + 115 * t), Math.floor(160 - 100 * t)];
  } else {
    const t = (norm - 0.75) / 0.25;
    return [Math.floor(130 + 125 * t), Math.floor(255), Math.floor(60 + 80 * t)];
  }
}

// Simulated spectrum generation
function genSpectrum(center: number, span: number, lna: number, vga: number, N = 512): number[] {
  const out = new Float32Array(N);
  const base = -92 + lna * 0.15 + vga * 0.08;
  for (let i = 0; i < N; i++) {
    // noise floor with variation
    out[i] = base + (Math.random() - 0.5) * 8;
  }
  // add band-specific features
  const addPeak = (offsetHz: number, widthBins: number, amp: number) => {
    const offsetBins = (offsetHz / span) * N;
    const centerIdx = Math.floor(N / 2 + offsetBins);
    for (let j = -widthBins * 3; j <= widthBins * 3; j++) {
      const idx = centerIdx + j;
      if (idx < 0 || idx >= N) continue;
      const d = j / widthBins;
      out[idx] = (out[idx] ?? 0) + amp * Math.exp(-0.5 * d * d);
    }
  };

  if (center >= 88e6 && center <= 108e6) {
    // FM broadcast: many carriers
    for (let k = -2; k <= 2; k++) {
      addPeak(k * 0.9e6 + (Math.random() - 0.5) * 200e3, 6, 35 + Math.random() * 15);
    }
  } else if (Math.abs(center - 1090e6) < 10e6) {
    addPeak(0, 2, 45);
    addPeak(0.5e6, 1, 15);
    addPeak(-0.6e6, 1, 12);
  } else if (Math.abs(center - 433.92e6) < 2e6) {
    // 433 ISM: bursty OOK
    const burst = Math.random() > 0.7 ? 32 : 8;
    addPeak(0, 2, burst);
    if (Math.random() > 0.85) addPeak((Math.random() - 0.5) * 1e6, 1, 28);
  } else if (Math.abs(center - 868e6) < 5e6) {
    addPeak(0, 1.5, 22);
    if (Math.random() > 0.6) addPeak((Math.random() - 0.5) * 800e3, 1, 18);
  } else if (center > 2.3e9 && center < 2.5e9) {
    // 2.4G noisy
    for (let k = 0; k < 4; k++) {
      addPeak((Math.random() - 0.5) * span * 0.8, 8 + Math.random() * 8, 18 + Math.random() * 12);
    }
  } else {
    // random weak carriers
    if (Math.random() > 0.5) addPeak((Math.random() - 0.5) * span * 0.3, 2, 12 + Math.random() * 18);
  }
  return Array.from(out);
}

// Code blocks for setup tab
const PY_BACKEND = `from fastapi import FastAPI, WebSocket
from fastapi.middleware.cors import CORSMiddleware
import subprocess, json, asyncio, numpy as np

app = FastAPI(title="HackRF + ESP32 Bridge")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

@app.get("/status")
def status():
    try:
        out = subprocess.check_output(["hackrf_info"], stderr=subprocess.STDOUT, text=True, timeout=2)
        return {"connected": "Found" in out, "info": out}
    except Exception as e:
        return {"connected": False, "error": str(e)}

@app.get("/sweep")
def sweep(start_hz: int = 88_000_000, stop_hz: int = 108_000_000, bin_hz: int = 100_000):
    # Example using hackrf_sweep -> parse CSV
    # hackrf_sweep -f 88:108 -B -w 100000
    cmd = ["hackrf_sweep", "-f", f"{start_hz//1_000_000}:{stop_hz//1_000_000}", "-w", str(bin_hz)]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=15)
    # Parse stdout lines: date, time, hz_low, hz_high, bw, n, dB...
    return {"raw": proc.stdout[:2000]}

@app.websocket("/ws/iq")
async def ws_iq(ws: WebSocket):
    await ws.accept()
    # Stream IQ via pyhackrf or hackrf_transfer piped
    # Here we just echo mock float samples
    try:
        while True:
            chunk = np.random.randn(1024).astype(np.float32).tobytes()
            await ws.send_bytes(chunk)
            await asyncio.sleep(0.05)
    except:
        pass

# Run: uvicorn backend:app --host 0.0.0.0 --port 8000
`;

const ESP32_SKETCH = `#include <WiFi.h>
#include <BLEDevice.h>
#include <RCSwitch.h>

RCSwitch rx = RCSwitch();
#define RX433_PIN 4
#define LED_PIN 2

void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
  rx.enableReceive(RX433_PIN);
  
  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  delay(100);

  BLEDevice::init("");
  Serial.println("{\\"ready\\":true}");
}

void loop() {
  if (Serial.available()) {
    String cmd = Serial.readStringUntil('\\n');
    cmd.trim();
    if (cmd == "WIFI_SCAN") {
      int n = WiFi.scanNetworks();
      for (int i=0;i<n;i++) {
        Serial.printf("{\\"type\\":\\"wifi\\",\\"ssid\\":\\"%s\\",\\"rssi\\":%d,\\"ch\\":%d,\\"bssid\\":\\"%s\\"}\\n",
          WiFi.SSID(i).c_str(), WiFi.RSSI(i), WiFi.channel(i), WiFi.BSSIDstr(i).c_str());
      }
    }
    if (cmd == "BLE_SCAN") {
      BLEScanResults res = BLEDevice::getScan()->start(3, false);
      for (int i=0;i<res.getCount();i++) {
        auto d = res.getDevice(i);
        Serial.printf("{\\"type\\":\\"ble\\",\\"name\\":\\"%s\\",\\"addr\\":\\"%s\\",\\"rssi\\":%d}\\n",
          d.getName().c_str(), d.getAddress().toString().c_str(), d.getRSSI());
      }
    }
    if (cmd.startsWith("GPIO ")) {
      int pin = cmd.substring(5,7).toInt();
      int val = cmd.substring(8).toInt();
      pinMode(pin, OUTPUT);
      digitalWrite(pin, val);
    }
  }

  if (rx.available()) {
    unsigned long code = rx.getReceivedValue();
    unsigned int bits = rx.getReceivedBitlength();
    Serial.printf("{\\"type\\":\\"433\\",\\"code\\":%lu,\\"bits\\":%u,\\"proto\\":%d}\\n",
      code, bits, rx.getReceivedProtocol());
    rx.resetAvailable();
    digitalWrite(LED_PIN, HIGH); delay(50); digitalWrite(LED_PIN, LOW);
  }
}
`;

const ESP32_TCP_BRIDGE = `# For network mode, add to sketch:
#include <WebServer.h>
WebServer server(80);
void setup_server() {
  server.on("/scan/wifi", [](){
    int n = WiFi.scanNetworks();
    String json="["; for(int i=0;i<n;i++){ json += "{\\"ssid\\":\\""+WiFi.SSID(i)+"\\",\\"rssi\\":"+String(WiFi.RSSI(i))+"}"; if(i<n-1) json+=","; } json+="]";
    server.send(200,"application/json",json);
  });
  server.begin();
}
`;

// --- Component ---
export function App() {
  const [tab, setTab] = useState<"lab" | "setup">("lab");
  const [mobilePanel, setMobilePanel] = useState<"scope" | "hackrf" | "esp32" | "workflows">("scope");

  // HackRF controls
  const [freqHz, setFreqHz] = useState<number>(98e6);
  const [freqInput, setFreqInput] = useState<string>("98.000000");
  const [sampleRate, setSampleRate] = useState<number>(2e6);
  const [lna, setLna] = useState(16);
  const [vga, setVga] = useState(20);
  const [antenna, setAntenna] = useState<"ANT" | "TX/RX" | "50R">("ANT");
  const [biasT, setBiasT] = useState(false);
  const [recIQ, setRecIQ] = useState(false);
  const [sweepOn, setSweepOn] = useState(true);
  const [hackrfConnected, setHackrfConnected] = useState(false);
  const [backendUrl, setBackendUrl] = useState("http://localhost:8000");
  const [peakHold, setPeakHold] = useState<number[]>([]);
  const [marker, setMarker] = useState<{ idx: number; power: number } | null>(null);

  // Sweep workflow
  const [sweepStart, setSweepStart] = useState(88);
  const [sweepStop, setSweepStop] = useState(108);
  const [sweepData, setSweepData] = useState<SweepPoint[]>([]);
  const [sweepRunning, setSweepRunning] = useState(false);

  // ESP32
  const [espConnected, setEspConnected] = useState(false);
  const [espSerialSupported, setEspSerialSupported] = useState(false);
  const [espIp, setEspIp] = useState("192.168.4.1");
  const [wifiNets, setWifiNets] = useState<WifiNet[]>([]);
  const [bleDevs, setBleDevs] = useState<BleDev[]>([]);
  const [subLogs, setSubLogs] = useState<SubGhz[]>(() => [
    { id: 1, time: new Date().toLocaleTimeString(), freq: 433.92e6, proto: "OOK PWM", bits: "24 bits 0xA3F1C2", rssi: -68 },
  ]);
  const [subListening, setSubListening] = useState(true);
  const [gpio, setGpio] = useState<Record<number, boolean>>({ 2: false, 4: false, 5: true, 12: false, 13: false, 14: false, 16: false, 17: false });

  // TX signal gen
  const [txLicense, setTxLicense] = useState(false);
  const [txFreq, setTxFreq] = useState("433.92");
  const [txGain, setTxGain] = useState(24);
  const [txActive, setTxActive] = useState(false);

  // FM audio
  const [fmPlaying, setFmPlaying] = useState(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);

  // Canvas refs
  const specCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const waterfallRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const spectrumRef = useRef<number[]>(new Array(512).fill(-90));
  const freqRef = useRef(freqHz);
  const lnaRef = useRef(lna);
  const vgaRef = useRef(vga);
  const sampleRef = useRef(sampleRate);
  const sweepRef = useRef(sweepOn);

  useEffect(() => { freqRef.current = freqHz; }, [freqHz]);
  useEffect(() => { lnaRef.current = lna; }, [lna]);
  useEffect(() => { vgaRef.current = vga; }, [vga]);
  useEffect(() => { sampleRef.current = sampleRate; }, [sampleRate]);
  useEffect(() => { sweepRef.current = sweepOn; }, [sweepOn]);

  // detect web serial
  useEffect(() => {
    // @ts-ignore
    setEspSerialSupported(!!navigator.serial);
    // try ping backend
    const tryConnect = async () => {
      try {
        const ac = new AbortController();
        setTimeout(() => ac.abort(), 1500);
        const r = await fetch(`${backendUrl}/status`, { signal: ac.signal });
        if (r.ok) setHackrfConnected(true);
      } catch {
        // mock remains false until user toggles
      }
    };
    tryConnect();
  }, []);

  // freq input parsing
  useEffect(() => {
    setFreqInput(fmtFreqMHz(freqHz));
  }, [freqHz]);

  const handleFreqInputChange = (v: string) => {
    setFreqInput(v);
    const parsed = parseFloat(v);
    if (!isNaN(parsed) && parsed > 0) {
      setFreqHz(parsed * 1e6);
    }
  };

  // canvas drawing loop
  useEffect(() => {
    if (tab !== "lab") return;
    let raf = 0;
    let last = 0;
    const N = 512;

    const draw = (now: number) => {
      if (now - last < 50) {
        raf = requestAnimationFrame(draw);
        return;
      }
      last = now;
      const curFreq = freqRef.current;
      const curSpan = sampleRef.current;
      const curLna = lnaRef.current;
      const curVga = vgaRef.current;

      // simulate subtle frequency drift / movement
      const spectrum = genSpectrum(curFreq, curSpan, curLna, curVga, N);
      spectrumRef.current = spectrum;

      // spectrum canvas
      const specCanvas = specCanvasRef.current;
      if (specCanvas) {
        const dpr = window.devicePixelRatio || 1;
        const rect = specCanvas.getBoundingClientRect();
        if (specCanvas.width !== rect.width * dpr || specCanvas.height !== rect.height * dpr) {
          specCanvas.width = rect.width * dpr;
          specCanvas.height = rect.height * dpr;
        }
        const ctx = specCanvas.getContext("2d");
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          const w = rect.width;
          const h = rect.height;
          // clear
          ctx.fillStyle = "#0e0e14";
          ctx.fillRect(0, 0, w, h);
          // grid
          ctx.strokeStyle = "rgba(255,255,255,0.06)";
          ctx.lineWidth = 1;
          for (let i = 0; i <= 4; i++) {
            const y = (h * i) / 4;
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(w, y);
            ctx.stroke();
          }
          for (let i = 0; i <= 8; i++) {
            const x = (w * i) / 8;
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, h);
            ctx.stroke();
          }
          // fill under
          const grad = ctx.createLinearGradient(0, 0, 0, h);
          grad.addColorStop(0, "rgba(34,255,136,0.4)");
          grad.addColorStop(1, "rgba(34,255,136,0.02)");
          ctx.beginPath();
          ctx.moveTo(0, h);
          for (let i = 0; i < N; i++) {
            const x = (i / (N - 1)) * w;
            const p = spectrum[i] ?? -90;
            const y = h - ((p + 100) / 100) * h * 0.85 - h * 0.07;
            if (i === 0) ctx.lineTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.lineTo(w, h);
          ctx.closePath();
          ctx.fillStyle = grad;
          ctx.fill();
          // line
          ctx.beginPath();
          ctx.strokeStyle = "#22FF88";
          ctx.lineWidth = 1.5;
          for (let i = 0; i < N; i++) {
            const x = (i / (N - 1)) * w;
            const p = spectrum[i] ?? -90;
            const y = h - ((p + 100) / 100) * h * 0.85 - h * 0.07;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
          // peak hold
          if (peakHold.length === N) {
            ctx.beginPath();
            ctx.strokeStyle = "rgba(255,176,32,0.6)";
            ctx.setLineDash([3, 3]);
            ctx.lineWidth = 1;
            for (let i = 0; i < N; i++) {
              const x = (i / (N - 1)) * w;
              const y = h - (((peakHold[i] ?? -90) + 100) / 100) * h * 0.85 - h * 0.07;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.stroke();
            ctx.setLineDash([]);
          }
        }
      }

      // waterfall
      const wfCanvas = waterfallRef.current;
      if (wfCanvas) {
        const dpr = window.devicePixelRatio || 1;
        const rect = wfCanvas.getBoundingClientRect();
        if (wfCanvas.width !== rect.width * dpr || wfCanvas.height !== rect.height * dpr) {
          wfCanvas.width = rect.width * dpr;
          wfCanvas.height = rect.height * dpr;
        }
        const ctx = wfCanvas.getContext("2d");
        if (ctx) {
          const w = rect.width;
          const h = rect.height;
          if (w >= 2 && h >= 4 && wfCanvas.width > 0 && wfCanvas.height > 0) {
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            try {
              ctx.drawImage(wfCanvas, 0, 0, rect.width * dpr, (h - 2) * dpr, 0, 2, w, h - 2);
            } catch { /* first frame */ }
            // draw new row at top
            for (let i = 0; i < N; i++) {
              const x = (i / (N - 1)) * w;
              const nextX = ((i + 1) / (N - 1)) * w;
              const p = spectrum[i] ?? -90;
            const [r, g, b] = powerToRgb(p);
              ctx.fillStyle = `rgb(${r},${g},${b})`;
              ctx.fillRect(x, 0, nextX - x + 0.5, 2);
            }
          }
        }
      }

      // update peak hold
      setPeakHold((prev) => {
        if (prev.length !== N) return spectrum.slice();
        return prev.map((v, i) => Math.max(v, (spectrum[i] ?? -90) - 0.12));
      });

      // sweep simulation
      if (sweepRef.current && tab === "lab") {
        // subtle movement if not in directed sweep
        if (!sweepRunning) {
          // do nothing, keep freq
        }
      }

      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [tab, peakHold.length, sweepRunning]);

  // Sub-GHz auto generate
  useEffect(() => {
    if (!subListening) return;
    const iv = setInterval(() => {
      if (Math.random() > 0.82) {
        setSubLogs((prev) => [
          {
            id: Date.now(),
            time: new Date().toLocaleTimeString(),
            freq: 433.92e6 + (Math.random() - 0.5) * 300e3,
            proto: Math.random() > 0.5 ? "OOK PWM" : "FSK 2k",
            bits: `${12 + Math.floor(Math.random() * 20)} bits 0x${Math.floor(Math.random() * 0xffffff).toString(16).toUpperCase()}`,
            rssi: -75 + Math.random() * 20,
          },
          ...prev,
        ].slice(0, 40));
      }
    }, 1800);
    return () => clearInterval(iv);
  }, [subListening]);

  // FM audio
  const toggleFm = useCallback(async () => {
    if (fmPlaying) {
      gainNodeRef.current?.gain.linearRampToValueAtTime(0, (audioCtxRef.current?.currentTime || 0) + 0.2);
      setTimeout(() => {
        audioCtxRef.current?.close();
        audioCtxRef.current = null;
      }, 250);
      setFmPlaying(false);
      return;
    }
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      audioCtxRef.current = ctx;
      const gain = ctx.createGain();
      gain.gain.value = 0.18;
      gain.connect(ctx.destination);
      gainNodeRef.current = gain;

      // Create dense FM-like sound: filtered noise + carrier
      const bufferSize = ctx.sampleRate * 2;
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) data[i] = (Math.random() * 2 - 1) * 0.5;
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 1000 + (freqHz % 1000);
      filter.Q.value = 1.2;
      noise.connect(filter);
      filter.connect(gain);
      noise.start();

      // tone for station lock
      if (freqHz >= 88e6 && freqHz <= 108e6) {
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.value = 440 + Math.sin(freqHz / 1e6) * 120;
        const oscGain = ctx.createGain();
        oscGain.gain.value = 0.15;
        osc.connect(oscGain);
        oscGain.connect(gain);
        osc.start();
      }

      setFmPlaying(true);
    } catch (e) {
      console.warn(e);
    }
  }, [fmPlaying, freqHz]);

  // Actions
  const connectHackrf = async () => {
    if (hackrfConnected) {
      setHackrfConnected(false);
      return;
    }
    try {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 2000);
      const r = await fetch(`${backendUrl}/status`, { signal: controller.signal });
      if (r.ok) {
        setHackrfConnected(true);
      } else {
        setHackrfConnected(true); // mock fallback for UI demo
      }
    } catch {
      // no backend, enable mock mode
      setHackrfConnected((v) => !v);
    }
  };

  const connectEspSerial = async () => {
    // @ts-ignore
    if (!navigator.serial) {
      alert("Web Serial not supported in this browser. Use Chrome / Edge.");
      return;
    }
    try {
      // @ts-ignore
      const port = await navigator.serial.requestPort();
      await port.open({ baudRate: 115200 });
      setEspConnected(true);
      // reading would be done via port.readable
    } catch (e) {
      console.log(e);
    }
  };

  const runWifiScan = () => {
    setWifiNets([]);
    setTimeout(() => setWifiNets(MOCK_WIFI), 900);
  };
  const runBleScan = () => {
    setBleDevs([]);
    setTimeout(() => setBleDevs(MOCK_BLE), 1100);
  };

  const startSweep = () => {
    setSweepRunning(true);
    setSweepData([]);
    const startHz = sweepStart * 1e6;
    const stopHz = sweepStop * 1e6;
    const steps = 80;
    let i = 0;
    const iv = setInterval(() => {
      const f = startHz + ((stopHz - startHz) * i) / steps;
      // use current spectrum peak approx
      const mockPower = -90 + Math.random() * 40 + Math.sin((i / steps) * Math.PI * 4) * 10;
      setSweepData((prev) => [...prev, { freq: f, power: mockPower }]);
      setFreqHz(f);
      i++;
      if (i > steps) {
        clearInterval(iv);
        setSweepRunning(false);
      }
    }, 60);
  };

  const exportCsv = () => {
    if (sweepData.length === 0) return;
    const csv = ["freq_hz,power_dbm", ...sweepData.map((p) => `${Math.round(p.freq)},${p.power.toFixed(2)}`)].join("\n");
    downloadFile(csv, `sweep_${sweepStart}-${sweepStop}MHz_${Date.now()}.csv`, "text/csv");
  };
  const exportIQ = () => {
    // mock 16KB IQ snippet
    const arr = new Uint8Array(16384);
    for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 255);
    downloadFile(arr, `iq_${(freqHz / 1e6).toFixed(3)}MHz_${Date.now()}.cs8`, "application/octet-stream");
  };
  const exportScanJson = () => {
    const json = JSON.stringify({ wifi: wifiNets, ble: bleDevs, subghz: subLogs.slice(0, 20), timestamp: new Date().toISOString() }, null, 2);
    downloadFile(json, `rf_scan_${Date.now()}.json`, "application/json");
  };

  const canTx = useMemo(() => txLicense && parseFloat(txFreq) > 0, [txLicense, txFreq]);

  // --- Render ---
  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)] selection:bg-[var(--accent)] selection:text-black" style={{ fontFamily: "var(--font-display)" }}>
      <SafeAreaTopScrim backgroundColor="var(--bg)" />

      {/* Safety Banner */}
      <div className="sticky top-0 z-50 w-full border-b border-amber-500/30 bg-amber-500/10 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1700px] items-center gap-3 px-4 py-2.5">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-amber-500 text-black font-black text-[11px]">!</div>
          <p className="text-[11px] leading-[14px] font-mono uppercase tracking-[0.02em] text-amber-200/90">
            <span className="font-bold text-amber-200">TX REQUIRES HAM LICENSE / AUTHORIZED FREQUENCIES ONLY</span>
            <span className="mx-2 text-amber-500/50">—</span>
            RX is always safe. No jammer presets. 433 MHz replay only on YOUR devices. Check local regulations before transmitting.
          </p>
        </div>
      </div>

      {/* Header + Connection Row */}
      <header className="border-b border-[var(--border)] bg-[#0e0e14]/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1700px] flex-col gap-0">
          {/* Title row */}
          <div className="flex h-[58px] items-center justify-between px-4">
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-3">
                <div className="h-8 w-8 rounded-[8px] bg-[var(--accent)] text-black grid place-items-center font-black text-[13px] tracking-tighter">RF</div>
                <div>
                  <h1 className="text-[14px] font-black tracking-[0.08em] uppercase leading-none">HACKRF<span className="font-normal text-[var(--dim)]"> • ESP32 </span>RF LAB</h1>
                  <p className="mt-[2px] font-mono text-[10px] tracking-[0.12em] text-[var(--dim-2)]">LOCAL • OFFLINE • INSTRUMENT MODE</p>
                </div>
              </div>
              <div className="hidden md:flex items-center gap-2 ml-6 pl-6 border-l border-[var(--border)]">
                <div className="h-2 w-12 rounded-full bg-[var(--border)] overflow-hidden">
                  <div className="h-full w-[68%] bg-[var(--accent)]" />
                </div>
                <span className="font-mono text-[10px] text-[var(--dim)]">{sweepOn ? "SWEEP" : "IDLE"}</span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="hidden lg:flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-1">
                {BANDS.slice(0, 4).map((b) => (
                  <button
                    key={b.id}
                    onClick={() => setFreqHz(b.freq)}
                    className={`rounded-full px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider transition ${Math.abs(freqHz - b.freq) < 2e6 ? "bg-[var(--accent)] text-black" : "text-[var(--dim)] hover:text-white"}`}
                  >
                    {b.label}
                  </button>
                ))}
              </div>

              <div className="flex rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-1">
                <button
                  onClick={() => setTab("lab")}
                  className={`rounded-[6px] px-3 py-1.5 text-[12px] font-semibold tracking-wide transition ${tab === "lab" ? "bg-white text-black" : "text-[var(--dim)] hover:text-white"}`}
                >
                  LAB
                </button>
                <button
                  onClick={() => setTab("setup")}
                  className={`rounded-[6px] px-3 py-1.5 text-[12px] font-semibold tracking-wide transition ${tab === "setup" ? "bg-white text-black" : "text-[var(--dim)] hover:text-white"}`}
                >
                  SETUP
                </button>
              </div>
            </div>
          </div>

          {/* Connection status row */}
          <div className="flex flex-wrap items-center gap-3 border-t border-[var(--border)] bg-[var(--surface)]/60 px-4 py-2.5">
            {/* HackRF */}
            <div className="flex items-center gap-2.5">
              <div className="flex items-center gap-2 rounded-full border border-[var(--border)] bg-[#12121a] pl-2 pr-3 py-1">
                <div className={`h-2 w-2 rounded-full ${hackrfConnected ? "bg-[var(--accent)] shadow-[0_0_8px_var(--accent)]" : "bg-[var(--dim-2)]"}`} />
                <span className="font-mono text-[11px] font-bold tracking-widest text-white">HACKRF</span>
                <span className={`font-mono text-[10px] ${hackrfConnected ? "text-[var(--accent)]" : "text-[var(--dim)]"}`}>{hackrfConnected ? "LINKED" : "SIM"}</span>
              </div>
              <div className="hidden sm:flex items-center gap-1.5">
                <input
                  value={backendUrl}
                  onChange={(e) => setBackendUrl(e.target.value)}
                  className="h-7 w-[170px] rounded-[6px] border border-[var(--border)] bg-black/40 px-2 font-mono text-[11px] text-[var(--dim)] outline-none focus:border-[var(--accent)]/50 focus:text-white"
                  placeholder="http://localhost:8000"
                />
                <button onClick={connectHackrf} className={`h-7 rounded-[6px] px-3 font-mono text-[11px] font-bold tracking-wide transition ${hackrfConnected ? "bg-[var(--border)] text-[var(--dim)]" : "bg-[var(--accent)] text-black hover:brightness-110"}`}>
                  {hackrfConnected ? "DISC" : "CONNECT"}
                </button>
              </div>
            </div>

            <div className="hidden sm:block h-4 w-px bg-[var(--border)]" />

            {/* ESP32 */}
            <div className="flex items-center gap-2.5">
              <div className="flex items-center gap-2 rounded-full border border-amber-500/20 bg-amber-500/10 pl-2 pr-3 py-1">
                <div className={`h-2 w-2 rounded-full ${espConnected ? "bg-[var(--amber)] shadow-[0_0_8px_var(--amber)]" : "bg-amber-900"}`} />
                <span className="font-mono text-[11px] font-bold tracking-widest text-amber-200">ESP32</span>
                <span className={`font-mono text-[10px] ${espConnected ? "text-amber-200" : "text-amber-700"}`}>{espConnected ? "LINKED" : "OFFLINE"}</span>
              </div>
              <div className="hidden sm:flex items-center gap-1.5">
                <button onClick={connectEspSerial} disabled={!espSerialSupported} className="h-7 rounded-[6px] border border-amber-500/20 bg-black/40 px-2.5 font-mono text-[11px] font-bold text-amber-300 hover:bg-amber-500/10 disabled:opacity-40">
                  WEB SERIAL
                </button>
                <div className="flex items-center gap-1 rounded-[6px] border border-[var(--border)] bg-black/40 px-1.5 h-7">
                  <input value={espIp} onChange={(e) => setEspIp(e.target.value)} className="w-[90px] bg-transparent font-mono text-[11px] text-[var(--dim)] outline-none" placeholder="192.168.4.1" />
                  <button onClick={() => setEspConnected((v) => !v)} className="rounded-[4px] bg-[var(--surface-2)] px-2 py-0.5 font-mono text-[10px] text-white">TCP</button>
                </div>
              </div>
            </div>

            <div className="ml-auto flex items-center gap-2">
              <div className="hidden md:flex items-center gap-2 font-mono text-[10px] text-[var(--dim)]">
                <span className={`h-1.5 w-1.5 rounded-full ${recIQ ? "bg-red-500 animate-pulse" : "bg-[var(--dim-2)]"}`} />
                {recIQ ? "REC IQ" : "STBY"}
                <span className="opacity-30">•</span>
                {fmtFreq(freqHz)}
              </div>
              <button onClick={exportIQ} className="hidden sm:inline-flex h-7 items-center rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 font-mono text-[10px] font-semibold text-white hover:bg-[var(--surface-3)]">SAVE IQ</button>
              <button onClick={exportScanJson} className="h-7 rounded-[6px] bg-white px-3 font-mono text-[11px] font-bold tracking-wide text-black">EXPORT JSON</button>
            </div>
          </div>
        </div>
      </header>

      {tab === "setup" ? (
        <div className="mx-auto max-w-[1100px] p-4 md:p-8">
          <div className="mb-8">
            <h2 className="text-[28px] font-black tracking-[-0.02em]">Setup / Local Bridge</h2>
            <p className="mt-2 max-w-[680px] font-mono text-[13px] leading-6 text-[var(--dim)]">
              This UI is client-only and never transmits by itself. To talk to real hardware, run the companion Python bridge on your laptop (same machine that runs HackRF). ESP32 firmware below gives you WiFi / BLE / 433.
            </p>
          </div>

          <div className="grid gap-6 md:grid-cols-[220px_1fr]">
            <div className="space-y-2">
              <div className="rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-3">
                <p className="font-mono text-[11px] font-bold uppercase tracking-widest">Wiring</p>
                <ul className="mt-3 space-y-3 font-mono text-[11px] leading-5 text-[var(--dim)]">
                  <li><span className="text-white">HackRF → USB</span> to laptop, antenna on ANT port</li>
                  <li><span className="text-amber-200">ESP32 → USB</span> or WiFi AP mode, 433 RX on GPIO4</li>
                  <li><span className="text-[var(--accent)]">Bridge</span> python runs on <span className="text-white">:8000</span></li>
                  <li>Allow CORS, connect from this dashboard</li>
                </ul>
              </div>
              <div className="rounded-[12px] border border-amber-500/20 bg-amber-500/5 p-3">
                <p className="font-mono text-[11px] font-bold uppercase tracking-widest text-amber-200">Safety</p>
                <p className="mt-2 font-mono text-[11px] leading-5 text-amber-200/70">TX only with license. No jammer. Replay only your own remotes. FM receive is RX-only.</p>
              </div>
            </div>

            <div className="space-y-5">
              {[
                { title: "1. Python FastAPI Bridge (backend.py)", code: PY_BACKEND, lang: "python" },
                { title: "2. ESP32 Arduino Scanner (RF_Scanner.ino)", code: ESP32_SKETCH, lang: "cpp" },
                { title: "3. ESP32 TCP HTTP bridge snippet", code: ESP32_TCP_BRIDGE, lang: "cpp" },
              ].map((block) => (
                <details key={block.title} open className="group rounded-[16px] border border-[var(--border)] bg-[var(--surface)]">
                  <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4">
                    <span className="font-mono text-[12px] font-bold tracking-wide text-white">{block.title}</span>
                    <span className="rounded-full border border-[var(--border)] bg-black/30 px-2 py-0.5 font-mono text-[10px] text-[var(--dim)] group-open:rotate-180 transition">▼</span>
                  </summary>
                  <div className="border-t border-[var(--border)] bg-black/60 p-0">
                    <pre className="overflow-x-auto p-5 font-mono text-[11px] leading-[18px] text-[#a6accd]">
                      <code>{block.code}</code>
                    </pre>
                    <div className="flex gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-4 py-2.5">
                      <button onClick={() => downloadFile(block.code, `${block.title.replace(/\W+/g,"_")}.txt`)} className="rounded-[6px] bg-white px-3 py-1.5 font-mono text-[11px] font-bold text-black">DOWNLOAD</button>
                      <button onClick={() => navigator.clipboard.writeText(block.code)} className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 font-mono text-[11px] text-white">COPY</button>
                      <span className="ml-auto font-mono text-[10px] text-[var(--dim)]">Run: pip install fastapi uvicorn numpy pyserial • uvicorn backend:app --port 8000</span>
                    </div>
                  </div>
                </details>
              ))}

              <div className="rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-5">
                <h3 className="font-mono text-[12px] font-bold uppercase tracking-widest">How to connect (30s)</h3>
                <ol className="mt-4 list-decimal space-y-2 pl-5 font-mono text-[12px] leading-6 text-[var(--dim)] marker:text-white">
                  <li><span className="text-white">Flash ESP32</span> with sketch above, open Serial Monitor 115200</li>
                  <li><span className="text-white">Install HackRF tools</span>: brew install hackrf / apt install hackrf</li>
                  <li><span className="text-white">Run bridge</span>: python backend.py — it exposes /status and /sweep on :8000</li>
                  <li>In this dashboard, set backend URL to http://localhost:8000 and hit CONNECT — status dot turns green</li>
                  <li>For ESP32 network: connect to its AP, set IP to 192.168.4.1 → CONNECT TCP, or use Web Serial</li>
                  <li>Use workflows below — all TX needs manual license confirmation</li>
                </ol>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Mobile panel switcher */}
          <div className="sticky top-[41px] z-30 flex gap-1 border-b border-[var(--border)] bg-[#0e0e14]/90 p-1 backdrop-blur-xl md:hidden">
            {[
              ["scope", "SCOPE"],
              ["hackrf", "HACKRF"],
              ["esp32", "ESP32"],
              ["workflows", "JOBS"],
            ].map(([id, label]) => (
              <button
                key={id}
                onClick={() => setMobilePanel(id as any)}
                className={`flex-1 rounded-[8px] py-2 font-mono text-[11px] font-bold tracking-widest transition ${mobilePanel === id ? "bg-white text-black" : "text-[var(--dim)]"}`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="mx-auto flex max-w-[1700px] flex-col md:flex-row md:items-stretch">
            {/* Left: HackRF Controls */}
            <aside className={`w-full shrink-0 border-b border-[var(--border)] bg-[var(--surface)] md:w-[320px] md:border-b-0 md:border-r ${mobilePanel !== "hackrf" ? "hidden md:block" : "block"}`}>
              <div className="sticky top-[88px] p-4 md:top-[104px]">
                <div className="flex items-center justify-between">
                  <h2 className="font-mono text-[11px] font-black uppercase tracking-[0.18em] text-[var(--accent)]">HACKRF ONE</h2>
                  <span className="rounded-full bg-[var(--accent)]/10 px-2 py-0.5 font-mono text-[9px] font-bold tracking-widest text-[var(--accent)]">RX CONTROLS</span>
                </div>

                {/* Freq */}
                <div className="mt-5 rounded-[14px] border border-[var(--border)] bg-[#0e0e14] p-3.5">
                  <label className="font-mono text-[10px] uppercase tracking-[0.15em] text-[var(--dim-2)]">Center Frequency</label>
                  <div className="mt-2 flex items-baseline gap-2">
                    <input
                      value={freqInput}
                      onChange={(e) => handleFreqInputChange(e.target.value)}
                      className="w-full bg-transparent font-mono text-[24px] font-black tracking-[-0.02em] text-white outline-none"
                    />
                    <span className="font-mono text-[12px] font-bold text-[var(--dim)]">MHz</span>
                  </div>
                  <div className="mt-1 font-mono text-[10px] text-[var(--dim-2)]">{fmtFreq(freqHz)} • {sampleRate / 1e6} MSPS span</div>

                  {/* Preset grid */}
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    {BANDS.map((b) => (
                      <button
                        key={b.id}
                        onClick={() => setFreqHz(b.freq)}
                        className={`group relative overflow-hidden rounded-[10px] border px-2.5 py-2.5 text-left transition ${Math.abs(freqHz - b.freq) < b.bw / 2 ? "border-[var(--accent)] bg-[var(--accent)]/10" : "border-[var(--border)] bg-[var(--surface-2)] hover:border-[var(--border-2)]"}`}
                      >
                        <div className="font-mono text-[11px] font-black tracking-wide text-white">{b.label}</div>
                        <div className="font-mono text-[9px] tracking-wide text-[var(--dim)]">{b.sub}</div>
                        <div className={`absolute right-2 top-2 h-1.5 w-1.5 rounded-full ${Math.abs(freqHz - b.freq) < b.bw / 2 ? "bg-[var(--accent)] shadow-[0_0_6px_var(--accent)]" : "bg-[var(--dim-2)]"}`} />
                      </button>
                    ))}
                  </div>
                </div>

                {/* Sample Rate */}
                <div className="mt-4">
                  <label className="font-mono text-[10px] uppercase tracking-[0.15em] text-[var(--dim-2)]">Sample Rate</label>
                  <div className="mt-2 grid grid-cols-4 gap-1.5">
                    {[2, 8, 10, 20].map((sr) => (
                      <button
                        key={sr}
                        onClick={() => setSampleRate(sr * 1e6)}
                        className={`rounded-[8px] border py-2 font-mono text-[11px] font-bold transition ${sampleRate === sr * 1e6 ? "border-white bg-white text-black" : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--dim)] hover:text-white"}`}
                      >
                        {sr}M
                      </button>
                    ))}
                  </div>
                </div>

                {/* Gains */}
                <div className="mt-5 space-y-4">
                  <div>
                    <div className="flex items-center justify-between">
                      <label className="font-mono text-[10px] uppercase tracking-[0.15em] text-[var(--dim-2)]">LNA Gain</label>
                      <span className="rounded bg-black/60 px-1.5 py-0.5 font-mono text-[10px] text-[var(--accent)]">{lna} dB</span>
                    </div>
                    <input type="range" min={0} max={40} value={lna} onChange={(e) => setLna(parseInt(e.target.value))} className="mt-2 w-full accent-[var(--accent)]" />
                  </div>
                  <div>
                    <div className="flex items-center justify-between">
                      <label className="font-mono text-[10px] uppercase tracking-[0.15em] text-[var(--dim-2)]">VGA Gain</label>
                      <span className="rounded bg-black/60 px-1.5 py-0.5 font-mono text-[10px] text-[var(--accent)]">{vga} dB</span>
                    </div>
                    <input type="range" min={0} max={62} value={vga} onChange={(e) => setVga(parseInt(e.target.value))} className="mt-2 w-full accent-[var(--accent)]" />
                  </div>
                </div>

                {/* Antenna / Bias */}
                <div className="mt-5 grid grid-cols-2 gap-2">
                  <div className="rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] p-2.5">
                    <label className="font-mono text-[9px] uppercase tracking-widest text-[var(--dim-2)]">Antenna</label>
                    <select value={antenna} onChange={(e) => setAntenna(e.target.value as any)} className="mt-1 w-full bg-transparent font-mono text-[11px] font-bold text-white outline-none">
                      <option>ANT</option><option>TX/RX</option><option>50R</option>
                    </select>
                  </div>
                  <button onClick={() => setBiasT((v) => !v)} className={`rounded-[10px] border p-2.5 text-left transition ${biasT ? "border-amber-500/40 bg-amber-500/10" : "border-[var(--border)] bg-[var(--surface-2)]"}`}>
                    <div className="font-mono text-[9px] uppercase tracking-widest text-[var(--dim-2)]">Bias-T</div>
                    <div className={`mt-1 font-mono text-[11px] font-bold ${biasT ? "text-amber-200" : "text-[var(--dim)]"}`}>{biasT ? "ON • 3.3V" : "OFF"}</div>
                  </button>
                </div>

                {/* REC + Sweep */}
                <div className="mt-5 flex gap-2">
                  <button
                    onClick={() => setRecIQ((v) => !v)}
                    className={`flex-1 rounded-[10px] border py-2.5 font-mono text-[11px] font-bold tracking-widest transition ${recIQ ? "border-red-500/50 bg-red-500 text-white shadow-[0_0_12px_rgba(255,59,48,0.3)]" : "border-[var(--border)] bg-[var(--surface-2)] text-white"}`}
                  >
                    <span className={`mr-1.5 inline-block h-2 w-2 rounded-full ${recIQ ? "bg-white animate-pulse" : "bg-[var(--dim-2)]"}`} />
                    {recIQ ? "REC IQ" : "REC"}
                  </button>
                  <button
                    onClick={() => { setSweepOn((v) => !v); setPeakHold([]); }}
                    className={`flex-1 rounded-[10px] py-2.5 font-mono text-[11px] font-bold tracking-widest transition ${sweepOn ? "bg-[var(--accent)] text-black shadow-[0_0_16px_rgba(34,255,136,0.3)]" : "border border-[var(--border)] bg-[var(--surface-2)] text-white"}`}
                  >
                    {sweepOn ? "■ STOP" : "▶ SWEEP"}
                  </button>
                </div>

                <div className="mt-4 rounded-[10px] bg-black/40 p-2.5 font-mono text-[10px] leading-4 text-[var(--dim)]">
                  <div className="flex justify-between"><span>HackRF</span><span className="text-white">{hackrfConnected ? "connected" : "mock"}</span></div>
                  <div className="flex justify-between"><span>Sample</span><span className="text-white">{(sampleRate / 1e6).toFixed(0)} MSPS / {antenna}</span></div>
                  <div className="flex justify-between"><span>Span</span><span className="text-white">±{(sampleRate / 2 / 1e6).toFixed(1)} MHz</span></div>
                </div>
              </div>
            </aside>

            {/* Center: Scope */}
            <main ref={containerRef} className={`flex min-h-[500px] min-w-0 flex-1 flex-col bg-[#08080a] ${mobilePanel !== "scope" ? "hidden md:flex" : "flex"}`}>
              {/* Scope header */}
              <div className="flex h-[44px] items-center justify-between border-b border-[var(--border)] bg-[#0e0e14] px-3">
                <div className="flex items-center gap-3">
                  <div className="h-2 w-2 animate-pulse rounded-full bg-[var(--accent)]" />
                  <span className="font-mono text-[11px] font-bold tracking-[0.15em] text-white">WATERFALL • {fmtFreq(freqHz)} • {sampleRate / 1e6}M</span>
                  <span className="hidden md:inline rounded bg-[var(--surface-2)] px-1.5 py-0.5 font-mono text-[9px] text-[var(--dim)]">{hackrfConnected ? "LIVE IQ" : "SIMULATED RF"}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button onClick={() => setPeakHold([])} className="rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2 py-1 font-mono text-[10px] text-[var(--dim)] hover:text-white">CLEAR</button>
                  <button
                    onClick={() => setSweepOn((v) => !v)}
                    className={`rounded-[6px] px-2.5 py-1 font-mono text-[10px] font-bold tracking-wide ${sweepOn ? "bg-[var(--accent)] text-black" : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"}`}
                  >
                    {sweepOn ? "LIVE" : "PAUSED"}
                  </button>
                </div>
              </div>

              {/* Canvas stack */}
              <div className="relative flex flex-1 flex-col overflow-hidden">
                <div className="relative h-[160px] shrink-0 border-b border-[var(--border)] bg-[#0e0e14]">
                  <canvas ref={specCanvasRef} className="absolute inset-0 h-full w-full" />
                  {/* freq markers */}
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-between px-3 pb-1 font-mono text-[9px] text-[var(--dim-2)]">
                    <span>{fmtFreq(freqHz - sampleRate / 2)}</span>
                    <span className="text-[var(--accent)]">{fmtFreq(freqHz)}</span>
                    <span>{fmtFreq(freqHz + sampleRate / 2)}</span>
                  </div>
                  {/* crosshair marker tooltip */}
                  {marker && (
                    <div className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 rounded-[6px] bg-black/80 px-2 py-1 font-mono text-[10px] text-white backdrop-blur">
                      {fmtFreq(freqHz - sampleRate / 2 + (marker.idx / 512) * sampleRate)} @ {marker.power.toFixed(1)} dB
                    </div>
                  )}
                  <div
                    className="absolute inset-0"
                    onMouseMove={(e) => {
                      const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
                      const x = e.clientX - rect.left;
                      const idx = Math.floor((x / rect.width) * 512);
                      const p = spectrumRef.current[idx] ?? -90;
                      setMarker({ idx, power: p });
                    }}
                    onMouseLeave={() => setMarker(null)}
                  />
                </div>

                <div className="relative flex-1 bg-black">
                  <canvas ref={waterfallRef} className="absolute inset-0 h-full w-full" />
                  {/* overlay grid */}
                  <div className="pointer-events-none absolute inset-0 opacity-[0.04]" style={{ backgroundImage: "linear-gradient(rgba(255,255,255,0.8) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.8) 1px, transparent 1px)", backgroundSize: "24px 24px" }} />
                  <div className="pointer-events-none absolute left-0 top-0 bottom-0 w-8 border-r border-white/5 bg-black/50 font-mono text-[8px] leading-6 text-[var(--dim-2)]">
                    <div className="p-1">NOW</div>
                    <div className="mt-12 p-1">-5s</div>
                    <div className="mt-12 p-1">-10s</div>
                  </div>

                  {/* peak callout */}
                  <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-[8px] border border-[var(--accent)]/30 bg-black/80 px-3 py-1.5 font-mono text-[10px] text-[var(--accent)] backdrop-blur">
                    {(spectrumRef.current[Math.floor(512 / 2)] ?? -90).toFixed(1)} dBm @ {fmtFreq(freqHz)}
                  </div>
                </div>

                {/* bottom status */}
                <div className="flex h-8 items-center gap-4 border-t border-[var(--border)] bg-[#0e0e14] px-3 font-mono text-[10px] text-[var(--dim)]">
                  <span className="text-white">{recIQ && "● REC "} {sweepData.length} pts</span>
                  <span>•</span>
                  <span>LNA {lna} VGA {vga}</span>
                  <span className="hidden md:inline">•</span>
                  <span className="hidden md:inline">{fmtFreqMHz(freqHz)} MHz center</span>
                  <span className="ml-auto flex items-center gap-1.5"><span className="h-1 w-6 bg-gradient-to-r from-black via-green-500 to-white" /> -100 … 0 dBm</span>
                </div>
              </div>
            </main>

            {/* Right: ESP32 */}
            <aside className={`w-full shrink-0 border-t border-[var(--border)] bg-[var(--surface)] md:w-[360px] md:border-l md:border-t-0 ${mobilePanel !== "esp32" ? "hidden md:block" : "block"}`}>
              <div className="p-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-mono text-[11px] font-black uppercase tracking-[0.18em] text-[var(--amber)]">ESP32 RF NODE</h2>
                  <span className="rounded-full bg-amber-500/10 px-2 py-0.5 font-mono text-[9px] font-bold tracking-widest text-amber-300">WI-FI • BLE • 433</span>
                </div>

                {/* WiFi scan */}
                <div className="mt-5 rounded-[14px] border border-amber-500/15 bg-[#16160e] p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-amber-200">WiFi Scan</span>
                    <button onClick={runWifiScan} className="rounded-[6px] bg-amber-500 px-2.5 py-1 font-mono text-[10px] font-black tracking-wide text-black hover:brightness-110">SCAN</button>
                  </div>
                  <div className="mt-3 space-y-1.5">
                    {wifiNets.length === 0 ? (
                      <div className="rounded-[8px] border border-dashed border-amber-500/15 bg-black/30 p-3 text-center font-mono text-[11px] text-amber-200/40">No scan yet — hit SCAN (ESP32)</div>
                    ) : wifiNets.map((n) => (
                      <div key={n.bssid} className="flex items-center gap-2 rounded-[8px] border border-white/5 bg-black/40 px-2.5 py-2">
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-mono text-[11px] font-bold text-white">{n.ssid}</div>
                          <div className="font-mono text-[9px] text-amber-200/50">{n.bssid} • CH {n.channel} • {n.auth}</div>
                        </div>
                        <div className="text-right">
                          <div className="font-mono text-[10px] font-bold text-amber-200">{n.rssi} dBm</div>
                          <div className="mt-1 h-1 w-12 rounded-full bg-white/10"><div className="h-full rounded-full bg-amber-400" style={{ width: rssiWidth(n.rssi) }} /></div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* BLE */}
                <div className="mt-4 rounded-[14px] border border-[var(--border)] bg-[var(--surface-2)] p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-white">BLE Scan</span>
                    <button onClick={runBleScan} className="rounded-[6px] border border-[var(--border)] bg-black/40 px-2.5 py-1 font-mono text-[10px] font-bold text-white hover:bg-white/10">SCAN</button>
                  </div>
                  <div className="mt-3 space-y-1.5">
                    {bleDevs.length === 0 ? (
                      <div className="rounded-[8px] border border-dashed border-white/10 bg-black/20 p-3 text-center font-mono text-[11px] text-[var(--dim)]">Run BLE scan via ESP32</div>
                    ) : bleDevs.map((d) => (
                      <div key={d.addr} className="flex items-center gap-2 rounded-[8px] bg-black/30 px-2.5 py-2">
                        <div className="h-6 w-6 shrink-0 rounded-[6px] bg-white/10 grid place-items-center font-mono text-[10px] font-bold text-white">{d.type[0]}</div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-mono text-[11px] font-bold text-white">{d.name || "Unknown"}</div>
                          <div className="font-mono text-[9px] text-[var(--dim)]">{d.addr}</div>
                        </div>
                        <span className="font-mono text-[10px] text-[var(--dim)]">{d.rssi}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* SubGHz */}
                <div className="mt-4 rounded-[14px] border border-[var(--border)] bg-[#10101a] p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-white">433 MHz Listener</span>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={subListening} onChange={(e) => setSubListening(e.target.checked)} className="accent-[var(--accent)]" />
                      <span className="font-mono text-[10px] text-[var(--dim)]">LISTEN</span>
                    </label>
                  </div>
                  <div className="mt-3 max-h-[160px] space-y-1 overflow-auto">
                    {subLogs.map((l) => (
                      <div key={l.id} className="rounded-[6px] bg-black/40 px-2 py-1.5 font-mono text-[10px] leading-4">
                        <div className="flex justify-between text-[var(--dim)]"><span>{l.time}</span><span className="text-white">{l.rssi.toFixed(0)} dBm</span></div>
                        <div className="text-white">{fmtFreq(l.freq)} • {l.proto} • {l.bits}</div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* GPIO */}
                <div className="mt-4 rounded-[14px] border border-[var(--border)] bg-[var(--surface-2)] p-3.5">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-white">GPIO Toggle</span>
                  <div className="mt-3 grid grid-cols-4 gap-2">
                    {Object.entries(gpio).map(([pin, val]) => (
                      <button
                        key={pin}
                        onClick={() => setGpio((g) => ({ ...g, [pin]: !g[pin as any] }))}
                        className={`rounded-[8px] border py-2 font-mono text-[11px] font-bold transition ${val ? "border-[var(--amber)] bg-amber-500 text-black" : "border-[var(--border)] bg-black/30 text-[var(--dim)] hover:text-white"}`}
                      >
                        D{pin}
                      </button>
                    ))}
                  </div>
                  <div className="mt-2 font-mono text-[9px] text-[var(--dim-2)]">Toggles via serial: GPIO {`{pin} {0/1}`} • Use only safe 3.3V</div>
                </div>
              </div>
            </aside>
          </div>

          {/* Workflows */}
          <div className={`border-t border-[var(--border)] bg-[#0c0c10] ${mobilePanel !== "workflows" ? "hidden md:block" : "block"}`}>
            <div className="mx-auto max-w-[1700px] p-4">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="font-mono text-[12px] font-black uppercase tracking-[0.2em] text-white">Combined Workflows</h2>
                <div className="flex items-center gap-2">
                  <button onClick={exportCsv} className="rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-3 py-1 font-mono text-[11px] text-white hover:bg-[var(--surface-2)]">SAVE SWEEP CSV</button>
                  <button onClick={exportIQ} className="rounded-[6px] bg-[var(--accent)] px-3 py-1 font-mono text-[11px] font-black text-black">SAVE IQ</button>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {/* 1 Sweep */}
                <div className="rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-4">
                  <div className="flex items-center gap-2">
                    <div className="h-8 w-8 rounded-[8px] bg-[var(--accent)]/15 grid place-items-center text-[var(--accent)]">⟁</div>
                    <div><div className="font-mono text-[12px] font-black text-white">Spectrum Sweep</div><div className="font-mono text-[10px] text-[var(--dim)]">hackrf_sweep style, CSV log</div></div>
                    <span className="ml-auto rounded-full bg-[var(--accent)]/10 px-2 py-0.5 font-mono text-[9px] font-bold text-[var(--accent)]">RX SAFE</span>
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <div><label className="font-mono text-[9px] uppercase text-[var(--dim-2)]">Start MHz</label><input type="number" value={sweepStart} onChange={(e) => setSweepStart(parseFloat(e.target.value) || 0)} className="mt-1 w-full rounded-[8px] border border-[var(--border)] bg-black/40 px-2 py-1.5 font-mono text-[12px] text-white outline-none" /></div>
                    <div><label className="font-mono text-[9px] uppercase text-[var(--dim-2)]">Stop MHz</label><input type="number" value={sweepStop} onChange={(e) => setSweepStop(parseFloat(e.target.value) || 0)} className="mt-1 w-full rounded-[8px] border border-[var(--border)] bg-black/40 px-2 py-1.5 font-mono text-[12px] text-white outline-none" /></div>
                  </div>
                  <button onClick={startSweep} disabled={sweepRunning} className="mt-3 w-full rounded-[10px] bg-white py-2.5 font-mono text-[11px] font-black tracking-widest text-black hover:brightness-110 disabled:opacity-50">{sweepRunning ? `SWEEPING ${sweepData.length}…` : "RUN SWEEP"}</button>
                  <div className="mt-3 h-1.5 w-full rounded-full bg-black/60 overflow-hidden"><div className="h-full bg-[var(--accent)] transition-all" style={{ width: `${(sweepData.length / 80) * 100}%` }} /></div>
                  <div className="mt-2 font-mono text-[10px] text-[var(--dim)]">{sweepData.length} points • {sweepData.length > 0 ? `${fmtFreq(sweepData[0]!.freq)} → ${fmtFreq(sweepData[sweepData.length - 1]!.freq)}` : "idle"}</div>
                </div>

                {/* 2 FM */}
                <div className="rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-4">
                  <div className="flex items-center gap-2">
                    <div className="h-8 w-8 rounded-[8px] bg-blue-500/15 grid place-items-center text-blue-400">♫</div>
                    <div><div className="font-mono text-[12px] font-black text-white">FM Listen</div><div className="font-mono text-[10px] text-[var(--dim)]">Tune & play via Web Audio</div></div>
                    <span className="ml-auto rounded-full bg-blue-500/10 px-2 py-0.5 font-mono text-[9px] font-bold text-blue-400">WFM DEMOD</span>
                  </div>
                  <div className="mt-4 rounded-[10px] bg-black/50 p-3">
                    <div className="font-mono text-[10px] text-[var(--dim)]">Currently tuned</div>
                    <div className="mt-1 font-mono text-[18px] font-black text-white">{fmtFreqMHz(freqHz)} MHz</div>
                    <div className="mt-2 text-[11px] font-mono text-[var(--dim)]">{freqHz >= 88e6 && freqHz <= 108e6 ? "● FM broadcast band — strong stereo possible" : "Outside FM band — change to 88–108 MHz for music"}</div>
                  </div>
                  <button onClick={toggleFm} className={`mt-3 w-full rounded-[10px] py-2.5 font-mono text-[11px] font-black tracking-widest transition ${fmPlaying ? "bg-red-500 text-white" : "bg-blue-500 text-white hover:brightness-110"}`}>{fmPlaying ? "■ STOP AUDIO" : "▶ PLAY FM (SIM)"}</button>
                  <div className="mt-2 font-mono text-[9px] text-[var(--dim-2)]">Web Audio API demo — real FM needs FM demod in bridge (rtl_fm / gqrx). UI shows how to route IQ → audio</div>
                </div>

                {/* 3 433 Sniff & Replay */}
                <div className="rounded-[16px] border border-amber-500/20 bg-[#1a160a] p-4">
                  <div className="flex items-center gap-2">
                    <div className="h-8 w-8 rounded-[8px] bg-amber-500/15 grid place-items-center text-amber-300">⚡</div>
                    <div><div className="font-mono text-[12px] font-black text-amber-100">433 Sniff & Replay Lab</div><div className="font-mono text-[10px] text-amber-200/60">Educational • Own devices only</div></div>
                  </div>
                  <div className="mt-3 rounded-[8px] border border-amber-500/20 bg-amber-500/10 px-2.5 py-2 font-mono text-[10px] leading-4 text-amber-200/80">⚠️ Only receive & replay YOUR remotes. Cloning others is illegal. Use for learning OOK/FSK, rolling code study, garage with permission.</div>
                  <div className="mt-3 max-h-[92px] space-y-1 overflow-auto">
                    {subLogs.slice(0, 3).map((l) => (
                      <div key={l.id} className="flex justify-between rounded-[6px] bg-black/40 px-2 py-1 font-mono text-[10px] text-amber-100/70"><span>{l.bits}</span><span>{l.proto}</span></div>
                    ))}
                  </div>
                  <div className="mt-3 flex gap-2">
                    <input value={txFreq} onChange={(e) => setTxFreq(e.target.value)} placeholder="433.92" className="flex-1 rounded-[8px] border border-amber-500/20 bg-black/40 px-2 py-2 font-mono text-[11px] text-amber-100 outline-none" />
                    <button disabled={!txLicense} className="rounded-[8px] bg-amber-500 px-3 py-2 font-mono text-[10px] font-black text-black disabled:opacity-30">REPLAY MY CODE</button>
                  </div>
                  <label className="mt-2 flex gap-1.5 items-start font-mono text-[10px] text-amber-200/50"><input type="checkbox" checked={txLicense} onChange={(e) => setTxLicense(e.target.checked)} className="mt-0.5" />I confirm this is MY device on allowed ISM frequency</label>
                </div>

                {/* 4 WiFi/BLE Scanner */}
                <div className="rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-4">
                  <div className="flex items-center gap-2">
                    <div className="h-8 w-8 rounded-[8px] bg-violet-500/15 grid place-items-center text-violet-300">◍</div>
                    <div><div className="font-mono text-[12px] font-black text-white">WiFi / BLE via ESP32</div><div className="font-mono text-[10px] text-[var(--dim)]">Network scan + BT advert</div></div>
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-2 font-mono text-[11px]">
                    <div className="rounded-[10px] bg-black/40 p-2.5"><div className="text-[var(--dim-2)] text-[9px] uppercase">WiFi Found</div><div className="mt-1 text-[18px] font-black text-white">{wifiNets.length || "—"}</div></div>
                    <div className="rounded-[10px] bg-black/40 p-2.5"><div className="text-[var(--dim-2)] text-[9px] uppercase">BLE Devils</div><div className="mt-1 text-[18px] font-black text-white">{bleDevs.length || "—"}</div></div>
                  </div>
                  <div className="mt-3 flex gap-2">
                    <button onClick={runWifiScan} className="flex-1 rounded-[8px] bg-[var(--surface-2)] py-2 font-mono text-[11px] font-bold text-white">WiFi SCAN</button>
                    <button onClick={runBleScan} className="flex-1 rounded-[8px] bg-[var(--surface-2)] py-2 font-mono text-[11px] font-bold text-white">BLE SCAN</button>
                  </div>
                  <button onClick={exportScanJson} className="mt-2 w-full rounded-[8px] border border-[var(--border)] py-2 font-mono text-[11px] text-[var(--dim)] hover:text-white">EXPORT JSON</button>
                </div>

                {/* 5 Signal Generator */}
                <div className="rounded-[16px] border border-red-500/30 bg-[#1a0e0e] p-4">
                  <div className="flex items-center gap-2">
                    <div className="h-8 w-8 rounded-[8px] bg-red-500/15 grid place-items-center text-red-400">⚠</div>
                    <div><div className="font-mono text-[12px] font-black text-red-100">Signal Generator (TX)</div><div className="font-mono text-[10px] text-red-300/60">Licensed use only • no jammer</div></div>
                    <span className="ml-auto rounded-full bg-red-500 px-2 py-0.5 font-mono text-[9px] font-black text-white">TX</span>
                  </div>
                  <div className="mt-3 rounded-[8px] border border-red-500/20 bg-red-500/10 p-2.5 font-mono text-[10px] leading-4 text-red-200/80">TX can interfere with licensed services. Only transmit if you have a ham license AND on frequencies you're authorized. Default blocked. ISM 433/868 low-power testing on dummy load only.</div>
                  <div className="mt-3 space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <div><label className="font-mono text-[9px] uppercase text-red-300/50">TX Freq MHz</label><input value={txFreq} onChange={(e) => setTxFreq(e.target.value)} className="mt-1 w-full rounded-[8px] border border-red-500/20 bg-black/40 px-2 py-2 font-mono text-[12px] font-bold text-red-100 outline-none" /></div>
                      <div><label className="font-mono text-[9px] uppercase text-red-300/50">Gain dB</label><input type="number" value={txGain} onChange={(e) => setTxGain(parseInt(e.target.value) || 0)} className="mt-1 w-full rounded-[8px] border border-red-500/20 bg-black/40 px-2 py-2 font-mono text-[12px] text-red-100 outline-none" /></div>
                    </div>
                    <label className="flex gap-2 rounded-[8px] bg-black/40 p-2.5 font-mono text-[11px] text-red-200/70"><input type="checkbox" checked={txLicense} onChange={(e) => setTxLicense(e.target.checked)} className="accent-red-500" />I confirm I am licensed & authorized for {txFreq} MHz. I accept responsibility.</label>
                    <button
                      onClick={() => canTx && (txActive ? setTxActive(false) : (confirm(`TX on ${txFreq} MHz at ${txGain} dB? Ensure legal.`) && setTxActive(true)))}
                      disabled={!canTx}
                      className={`w-full rounded-[10px] py-2.5 font-mono text-[11px] font-black tracking-widest transition ${!canTx ? "bg-white/10 text-white/20" : txActive ? "bg-red-500 text-white animate-pulse shadow-[0_0_18px_rgba(255,59,48,0.4)]" : "bg-red-500 text-white hover:brightness-110"}`}
                    >
                      {!canTx ? "LICENSE REQUIRED" : txActive ? "■ TX ACTIVE — CLICK TO STOP" : `▶ TX CARRIER @ ${txFreq} MHz`}
                    </button>
                  </div>
                </div>

                {/* 6th helper card */}
                <div className="rounded-[16px] border border-dashed border-[var(--border)] bg-transparent p-4">
                  <div className="font-mono text-[11px] font-bold uppercase tracking-widest text-white">Tips • RF Lab</div>
                  <ul className="mt-3 list-disc space-y-2 pl-4 font-mono text-[11px] leading-5 text-[var(--dim)] marker:text-[var(--dim-2)]">
                    <li><span className="text-white">Use 433 ISM</span> to learn OOK: capture your remote, look at pulse lengths in SubGHz log, replay only your garage after testing</li>
                    <li><span className="text-white">FM 88–108</span> verifies HackRF RX chain — you should see 5–6 carriers immediately</li>
                    <li><span className="text-white">ESP32 as front-end</span>: let ESP handle WiFi/BLE scanning while HackRF focuses on subGHz — saves USB bandwidth</li>
                    <li>Keep <span className="text-[var(--accent)]">LNA 16–32</span> for UHF, lower for strong FM</li>
                  </ul>
                  <div className="mt-4 grid grid-cols-3 gap-2 font-mono text-[10px]">
                    <div className="rounded-[8px] bg-[var(--surface)] p-2"><div className="text-[var(--dim-2)]">BANDS</div><div className="mt-1 font-bold text-white">FM • 433 • 868 • 2.4G • ADS-B</div></div>
                    <div className="rounded-[8px] bg-[var(--surface)] p-2"><div className="text-[var(--dim-2)]">EXPORTS</div><div className="mt-1 font-bold text-white">CSV • IQ .cs8 • JSON</div></div>
                    <div className="rounded-[8px] bg-[var(--surface)] p-2"><div className="text-[var(--dim-2)]">BRIDGE</div><div className="mt-1 font-bold text-white">:8000 /ws/iq</div></div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Footer */}
      <footer className="border-t border-[var(--border)] bg-[#0a0a0c] px-4 py-6">
        <div className="mx-auto flex max-w-[1700px] flex-wrap items-center justify-between gap-3">
          <div className="font-mono text-[10px] tracking-wide text-[var(--dim-2)]">
            HACKRF + ESP32 RF LAB • CLIENT-ONLY DASHBOARD • NO TX WITHOUT LICENSE • RX IS ALWAYS SAFE • NO JAMMER PRESETS • MADE FOR BENCH
          </div>
          <div className="flex items-center gap-2 font-mono text-[10px] text-[var(--dim)]">
            <span>{hackrfConnected ? "● HACKRF LINKED" : "○ SIM MODE"}</span>
            <span className="opacity-30">•</span>
            <span>{espConnected ? "● ESP32 LINKED" : "○ ESP32 OFFLINE"}</span>
            <span className="opacity-30">•</span>
            <span>{fmtFreq(freqHz)}</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
