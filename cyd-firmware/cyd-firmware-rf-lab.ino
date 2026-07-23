/*
 * CYD Firmware for RF Lab - Cheap Yellow Display
 * Board: ESP32-2432S028 (Cheap Yellow Display) - CYD
 * 
 * Features:
 * - Top bar: frequency and connection status
 * - Spectrum bar / waterfall from WiFi scan RSSI or HackRF serial
 * - Touch buttons: 2m band, 70cm band, 146.52 MHz, 446.0 MHz
 * - Touch controls: WiFi Scan, BLE Scan, Signal View
 * - Standalone operation: works without HackRF
 * - HackRF bridge: reads simple text protocol over Serial: "FREQ:146520000" "RSSI:-45, -60, ..."
 * 
 * Libraries required:
 * - TFT_eSPI by Bodmer (use CYD setup)
 * - XPT2046_Touchscreen (optional, CYD uses XPT2046)
 * 
 * Setup for TFT_eSPI:
 * 1. In Arduino IDE: Manage Libraries -> Install TFT_eSPI
 * 2. Edit User_Setup_Select.h -> comment all, uncomment #include <User_Setups/Setup14_ST7789.h> or use CYD custom
 *    Better: copy the CYD config from examples. For most CYD:
 *    - ST7789 or ILI9341 driver (check your CYD)
 *    - This sketch assumes ILI9341 240x320 setup for 2.8" CYD
 * 
 * For this sketch we use TFT_eSPI with default CYD pins:
 * TFT_MOSI 13, MISO 12, SCLK 14, CS 15, DC 2, RST -1 (or 15), BL 21, TOUCH CS 33
 */

#include <TFT_eSPI.h>
#include <XPT2046_Touchscreen.h>
#include <WiFi.h>
#include <BLEDevice.h>
#include <BLEUtils.h>
#include <BLEScan.h>

// CYD Touch pins
#define XPT2046_IRQ 36
#define XPT2046_MOSI 32
#define XPT2046_MISO 39
#define XPT2046_CLK 25
#define XPT2046_CS 33

SPIClass touchSPI(VSPI);
XPT2046_Touchscreen ts(XPT2046_CS, XPT2046_IRQ);
TFT_eSPI tft = TFT_eSPI();

// State
long currentFreq = 146520000; // Hz - default 146.52 calling
String currentBand = "2M CALL";
bool isHackRFConnected = false;
unsigned long lastHackRF = 0;

// Scan data
#define SPECTRUM_BINS 32
int spectrum[SPECTRUM_BINS];
int wifiCount = 0;
struct WiFiNet { String ssid; int rssi; int chan; };
WiFiNet wifiList[20];

// UI layout
#define TOP_BAR_H 28
#define BOTTOM_BAR_H 48
#define BTN_H 36
#define BTN_W 74

enum Mode { MODE_SPECTRUM, MODE_WIFI, MODE_BLE };
Mode currentMode = MODE_SPECTRUM;

// Touch areas
struct Button { int x, y, w, h; String label; };
Button buttons[8];

void setup() {
  Serial.begin(115200);
  Serial.println("CYD RF Lab starting...");

  // Init TFT
  tft.init();
  tft.setRotation(1); // Landscape 320x240
  tft.fillScreen(TFT_BLACK);
  
  // Backlight ON (CYD BL pin 21)
  pinMode(21, OUTPUT);
  digitalWrite(21, HIGH);

  // Init touch
  touchSPI.begin(XPT2046_CLK, XPT2046_MISO, XPT2046_MOSI, XPT2046_CS);
  ts.begin(touchSPI);
  ts.setRotation(1);

  // Init BLE
  BLEDevice::init("");

  // Init spectrum with noise
  for (int i=0; i<SPECTRUM_BINS; i++) spectrum[i] = random(10, 40);

  drawUI();
  setupButtons();
  
  // Initial WiFi scan placeholder
  wifiCount = 0;
}

void loop() {
  // Check serial for HackRF bridge
  checkHackRFSerial();

  // Check touch
  if (ts.tirqTouched() && ts.touched()) {
    TS_Point p = ts.getPoint();
    // Map raw to screen coords (calibration typical for CYD)
    // These values may need tuning for your board
    int x = map(p.x, 3800, 400, 0, 320);
    int y = map(p.y, 400, 3800, 0, 240);
    handleTouch(x, y);
    delay(200); // debounce
  }

  // Animate spectrum a bit when idle
  if (currentMode == MODE_SPECTRUM && millis() % 150 == 0) {
    for (int i=0; i<SPECTRUM_BINS; i++) {
      if (!isHackRFConnected) {
        spectrum[i] += random(-3, 4);
        spectrum[i] = constrain(spectrum[i], 5, 90);
      }
    }
    drawSpectrum();
  }

  // Show disconnected if no HackRF msg for 5 sec
  if (isHackRFConnected && millis() - lastHackRF > 5000) {
    isHackRFConnected = false;
    drawTopBar();
  }
}

void setupButtons() {
  // Row 1: Band presets
  buttons[0] = {2,  220-42, 74, 34, "2M 144-148"};
  buttons[1] = {80, 220-42, 74, 34, "70CM 420-450"};
  buttons[2] = {158,220-42, 74, 34, "146.52"};
  buttons[3] = {236,220-42, 74, 34, "446.0"};
  // Row 2: Actions
  buttons[4] = {2,  220, 74, 34, "WiFi Scan"};
  buttons[5] = {80, 220, 74, 34, "BLE Scan"};
  buttons[6] = {158,220, 74, 34, "Spectrum"};
  buttons[7] = {236,220, 74, 34, "Clear"};
}

void drawUI() {
  tft.fillScreen(TFT_BLACK);
  drawTopBar();
  drawSpectrumBox();
  drawButtons();
}

void drawTopBar() {
  tft.fillRect(0, 0, 320, TOP_BAR_H, 0x0841); // dark blue-grey
  tft.setTextColor(TFT_WHITE, 0x0841);
  tft.setTextSize(1);
  tft.setCursor(4, 6);
  tft.print(currentBand);
  
  tft.setCursor(100, 6);
  tft.setTextColor(TFT_YELLOW, 0x0841);
  // Show freq in MHz
  float mhz = currentFreq / 1000000.0;
  tft.printf("%.3f MHz", mhz);

  // Status right
  tft.setCursor(240, 6);
  if (isHackRFConnected) {
    tft.setTextColor(TFT_GREEN, 0x0841);
    tft.print("HackRF OK");
  } else {
    tft.setTextColor(TFT_DARKGREY, 0x0841);
    tft.print("CYD Solo");
  }
}

void drawSpectrumBox() {
  // Box area: below top bar, above buttons
  int x = 2, y = TOP_BAR_H+2, w = 316, h = 132;
  tft.drawRect(x, y, w, h, TFT_DARKGREY);
  if (currentMode == MODE_SPECTRUM) {
    tft.setCursor(6, y+2);
    tft.setTextColor(TFT_CYAN, TFT_BLACK);
    tft.setTextSize(1);
    tft.print("RX Level  |  2M / 70CM View");
  } else if (currentMode == MODE_WIFI) {
    tft.setCursor(6, y+2);
    tft.print("WiFi Networks - Tap for detail");
  }
  drawSpectrum();
}

void drawSpectrum() {
  int bx = 4, by = TOP_BAR_H+14, bw = 312, bh = 118;
  // clear inside
  tft.fillRect(bx, by, bw, bh, TFT_BLACK);

  if (currentMode == MODE_SPECTRUM) {
    int barW = bw / SPECTRUM_BINS;
    for (int i=0; i<SPECTRUM_BINS; i++) {
      int barH = map(spectrum[i], 0, 100, 0, bh-4);
      int x = bx + i*barW;
      int y = by + bh - barH;
      uint16_t color = TFT_GREEN;
      if (spectrum[i] > 75) color = TFT_RED;
      else if (spectrum[i] > 55) color = TFT_YELLOW;
      tft.fillRect(x+1, y, barW-2, barH, color);
    }
    // Draw freq markers
    tft.setTextColor(TFT_DARKGREY);
    tft.setCursor(bx, by+bh-10);
    tft.print(String(currentFreq/1000000 - 1) + "M");
    tft.setCursor(bx+bw-40, by+bh-10);
    tft.print(String(currentFreq/1000000 + 1) + "M");
  } 
  else if (currentMode == MODE_WIFI) {
    tft.setTextColor(TFT_WHITE);
    tft.setTextSize(1);
    int yy = by;
    if (wifiCount==0) {
      tft.setCursor(bx+4, yy+4);
      tft.print("No scan yet - tap WiFi Scan");
    } else {
      for (int i=0; i<min(wifiCount, 8); i++) {
        tft.setCursor(bx+4, yy + i*14);
        if (wifiList[i].rssi > -60) tft.setTextColor(TFT_GREEN);
        else if (wifiList[i].rssi > -75) tft.setTextColor(TFT_YELLOW);
        else tft.setTextColor(TFT_RED);
        tft.printf("%d) %s %d dBm Ch%d", i+1, wifiList[i].ssid.substring(0,12).c_str(), wifiList[i].rssi, wifiList[i].chan);
      }
    }
  }
  else if (currentMode == MODE_BLE) {
    tft.setCursor(bx+4, by+4);
    tft.setTextColor(TFT_WHITE);
    tft.print("BLE Scan mode - scanning...");
  }
}

void drawButtons() {
  for (int i=0; i<8; i++) {
    uint16_t bg = TFT_DARKGREY;
    if (i<4) bg = tft.color565(30,60,90); // band blue
    if (i==2 || i==3) bg = tft.color565(90,40,10); // calling orange
    if (i>=4) bg = tft.color565(40,40,40);
    
    tft.fillRoundRect(buttons[i].x, buttons[i].y, buttons[i].w, buttons[i].h, 4, bg);
    tft.drawRoundRect(buttons[i].x, buttons[i].y, buttons[i].w, buttons[i].h, 4, TFT_WHITE);
    tft.setTextColor(TFT_WHITE, bg);
    tft.setTextSize(1);
    // center text approx
    int tw = buttons[i].label.length()*6;
    int tx = buttons[i].x + (buttons[i].w - tw)/2;
    if (tx < buttons[i].x+2) tx = buttons[i].x+2;
    tft.setCursor(tx, buttons[i].y + 12);
    // short labels for small buttons
    String lbl = buttons[i].label;
    if (lbl == "2M 144-148") lbl = "2M";
    if (lbl == "70CM 420-450") lbl = "70CM";
    if (lbl == "WiFi Scan") lbl = "WiFi";
    if (lbl == "BLE Scan") lbl = "BLE";
    tft.print(lbl);
  }
}

void handleTouch(int x, int y) {
  for (int i=0; i<8; i++) {
    if (x >= buttons[i].x && x <= buttons[i].x+buttons[i].w &&
        y >= buttons[i].y && y <= buttons[i].y+buttons[i].h) {
      pressButton(i);
      return;
    }
  }
}

void pressButton(int idx) {
  tft.fillRoundRect(buttons[idx].x, buttons[idx].y, buttons[idx].w, buttons[idx].h, 4, TFT_WHITE);
  delay(80);
  drawButtons();

  switch(idx) {
    case 0: // 2M
      currentFreq = 146000000;
      currentBand = "2M 144-148";
      sendFreqToHackRF(currentFreq);
      break;
    case 1: // 70CM
      currentFreq = 433000000; // center, can tune to 420-450
      currentBand = "70CM 420-450";
      sendFreqToHackRF(currentFreq);
      break;
    case 2: // 146.52
      currentFreq = 146520000;
      currentBand = "2M CALL 146.52";
      sendFreqToHackRF(currentFreq);
      break;
    case 3: // 446.0
      currentFreq = 446000000;
      currentBand = "70CM CALL 446.0";
      sendFreqToHackRF(currentFreq);
      break;
    case 4: // WiFi Scan
      doWiFiScan();
      break;
    case 5: // BLE Scan
      doBLEScan();
      break;
    case 6: // Spectrum mode
      currentMode = MODE_SPECTRUM;
      drawSpectrumBox();
      break;
    case 7: // Clear
      for (int i=0;i<SPECTRUM_BINS;i++) spectrum[i]=random(10,40);
      wifiCount=0;
      currentMode = MODE_SPECTRUM;
      drawSpectrumBox();
      break;
  }
  drawTopBar();
}

void doWiFiScan() {
  currentMode = MODE_WIFI;
  drawSpectrumBox();
  tft.setCursor(4, TOP_BAR_H+14+20);
  tft.setTextColor(TFT_YELLOW);
  tft.print("Scanning WiFi...");
  
  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  delay(100);
  int n = WiFi.scanNetworks();
  wifiCount = min(n, 20);
  for (int i=0;i<wifiCount;i++) {
    wifiList[i].ssid = WiFi.SSID(i);
    wifiList[i].rssi = WiFi.RSSI(i);
    wifiList[i].chan = WiFi.channel(i);
    // Fill spectrum from RSSI for fun
    if (i < SPECTRUM_BINS) {
      spectrum[i] = map(WiFi.RSSI(i), -100, -30, 5, 95);
    }
  }
  // Sort by signal strength
  for (int i=0;i<wifiCount-1;i++) for (int j=i+1;j<wifiCount;j++) if (wifiList[j].rssi > wifiList[i].rssi) {
    WiFiNet tmp = wifiList[i]; wifiList[i]=wifiList[j]; wifiList[j]=tmp;
  }
  
  drawSpectrum();
  Serial.printf("WiFi scan done: %d nets\n", n);
}

void doBLEScan() {
  currentMode = MODE_BLE;
  drawSpectrumBox();
  BLEScan* pScan = BLEDevice::getScan();
  pScan->setActiveScan(true);
  pScan->setInterval(100);
  pScan->setWindow(99);
  BLEScanResults results = pScan->start(5, false);
  int count = results.getCount();
  
  tft.fillRect(4, TOP_BAR_H+14+10, 312, 100, TFT_BLACK);
  tft.setCursor(6, TOP_BAR_H+20);
  tft.setTextColor(TFT_WHITE);
  tft.printf("Found %d BLE devices", count);
  for (int i=0;i<min(count,6);i++) {
    BLEAdvertisedDevice d = results.getDevice(i);
    tft.setCursor(6, TOP_BAR_H+36 + i*16);
    String name = d.getName().c_str();
    if (name=="") name = d.getAddress().toString().c_str();
    tft.printf("%d) %s %d dBm", i+1, name.substring(0,16).c_str(), d.getRSSI());
    if (i < SPECTRUM_BINS) spectrum[i] = map(d.getRSSI(), -100, -30, 5, 95);
  }
  pScan->clearResults();
  currentMode = MODE_SPECTRUM; // go back after show
}

void checkHackRFSerial() {
  // Simple text protocol from HackRF bridge python:
  // Lines like: FREQ:146520000
  //            RSSI:-20,-30,-40,... (32 values 0-100 or dBm)
  //            STATUS: connected
  if (Serial.available()) {
    String line = Serial.readStringUntil('\n');
    line.trim();
    if (line.startsWith("FREQ:")) {
      long f = line.substring(5).toInt();
      if (f>0) { currentFreq = f; drawTopBar(); }
      isHackRFConnected = true;
      lastHackRF = millis();
    } else if (line.startsWith("RSSI:")) {
      String data = line.substring(5);
      int idx=0;
      int start=0;
      for (int i=0;i<=data.length() && idx<SPECTRUM_BINS;i++) {
        if (i==data.length() || data.charAt(i)==',') {
          String v = data.substring(start, i);
          int val = v.toInt();
          // If dBm negative, convert to 0-100
          if (val < 0) val = map(val, -100, -10, 0, 100);
          spectrum[idx] = constrain(val, 0, 100);
          idx++;
          start=i+1;
        }
      }
      isHackRFConnected = true;
      lastHackRF = millis();
      if (currentMode==MODE_SPECTRUM) drawSpectrum();
    } else if (line.startsWith("STATUS")) {
      isHackRFConnected = true;
      lastHackRF = millis();
      drawTopBar();
    }
  }
}

void sendFreqToHackRF(long freq) {
  // Send to serial - Python bridge can forward to HackRF
  Serial.printf("SETFREQ:%ld\n", freq);
}
