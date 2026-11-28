#include <ESP32-HUB75-MatrixPanel-I2S-DMA.h>

#include <WiFi.h>
#include <PubSubClient.h>
#include <Wire.h>
#include <ArduinoJson.h>
#include <Preferences.h>

Preferences preferences;

#include <Adafruit_ADS1X15.h>
#include <Wire.h>

#include <Adafruit_MCP23X17.h>

// Spawn the Adafruit object
Adafruit_MCP23X17 mcp;

// 4 modules on Bus A (Main)
Adafruit_ADS1015 adsBusA[4];
const uint8_t addrA[4] = {0x48, 0x49, 0x4A, 0x4B};

// 1 module on Bus B (Secondary)
Adafruit_ADS1015 adsBusB;
const uint8_t addrB = 0x49;
TaskHandle_t Task1;




const char* ssid = "Droidco 2.4G";
const char* password = "Droidco444";


const char* mqtt_server = "143.198.61.122";

WiFiClient espClient;
PubSubClient client(espClient);
long lastMsg = 0;
char msg[50];
int value = 0;

unsigned static long timer = 0;
unsigned static long startTime = 0;
boolean isConnect = false;
boolean isDisconnect = true;
boolean isOnline = false;
boolean isPause = false;
boolean isPauseApp = false;
boolean isModeApplied = false;
boolean isGameRunning = false;
boolean isAppEnd = false;
boolean isGameEnd = false;          // tracks when a game has just ended
unsigned long gameEndTime = 0;      // millis() snapshot of when the game ended


String sessionId = "";
int curCorrect = 0;
int curWrong = 0;
boolean isApp = false;



#define PANEL_RES_X 64
#define PANEL_RES_Y 64
#define PANEL_CHAIN 1

MatrixPanel_I2S_DMA *dma_display = nullptr;

uint16_t myBLACK, myWHITE, myRED, myGREEN, myBLUE, myCYAN, myYELLOW, myTEAL, myMAGENTA, myPURPLE, myORANGE;



#include <Adafruit_NeoPixel.h>

#define NUM_LEDS 320
#define DATA_PIN 3

// Adafruit NeoPixel Setup
Adafruit_NeoPixel strip(NUM_LEDS, DATA_PIN, NEO_GBR + NEO_KHZ800);

#define startBtn 8
#define pauseBtn 9
#define modeBtn 6
#define beginnerBtn 10
#define interBtn 11
#define rstBtn 12

#define buzPin 1

typedef struct {
  int ledNo;
  int hand;
} presets;

typedef struct {
  int ledNo;
  int hand;
} pegVar;

boolean isStart = false;
boolean isStartGame = false;
#define left 0
#define right 1

#define noPeg  45
#define leftPegMin 10
#define leftPegMax 120
#define rightPegMin 120
#define rightPegMax 200

unsigned static long gameTimer = 0;
unsigned static long timeLeft = 0;
pegVar lastPeg = { -1, false};



int pegIdx[4][5] = {
  {0, 1, 2, 3, 4},
  {5, 6, 7, 8, 9},
  {16, 17, 18, 13, 14},
  {15, 16, 17, 18, 19}
};


int ledIDX[20] = {
  19, 18, 17, 16, 15,
  10, 11, 12, 13, 14,
  9, 8, 7, 6, 5,
  0, 1, 2, 3, 4
};


boolean isBtn() {
  return !digitalRead(16);
}

boolean isStartedBtn() {
  return !mcp.digitalRead(startBtn);
}

boolean isPauseBtn() {
  return !mcp.digitalRead(pauseBtn);
}

boolean isModeBtn() {
  return !mcp.digitalRead(modeBtn);
}

boolean isBeginnerBtn() {
  return !mcp.digitalRead(beginnerBtn);
}

boolean isInterBtn() {
  return !mcp.digitalRead(interBtn);
}

boolean isRst() {
  return !mcp.digitalRead(rstBtn);
}
//uncomment the following lines if you're using SPI
#define MAX_PRES 200

int curSize = 0;
presets runningPreset[MAX_PRES];
presets customPreset[MAX_PRES];


long long beginnerTime = 30; //30 seconds
presets beginnerPreset[8] = {{10, left}, {1, right}, {2, left}, {3, right}, {4, left}, {11, right}, {7, left}, {8, right}};
presets interPreset[12] = {{19, left}, {16, right}, {1, right}, {2, left}, {12, right}, {13, right}, {9, left}, {7, left}, {2, left}, {18, right}, {17, left}, {16, right}};
int curScore = 0;
String a;
String b;

#define thres 100

int irVal[20];

int irThres[20];

int irIndex[20] = {
  15, 16, 17, 18, 19,
  10, 11, 12, 13, 14,
  5, 6, 7, 8, 9,
  0, 1, 2, 3, 4

};

void getIrVal() {
  int tempIr[20];
  int idx = 0;
  for (int b = 0; b < 4; b++) {
    for (int ch = 0; ch < 4; ch++) {
      int16_t val = adsBusA[b].readADC_SingleEnded(ch);
      tempIr[idx++] = val;
    }
  }

  // Read last 4 channels from Bus B
  for (int ch = 0; ch < 4; ch++) {
    int16_t val = adsBusB.readADC_SingleEnded(ch);
    tempIr[idx++] = val;
  }

  idx = 0;
  for (int x = 0; x < 20; x++) {
    irVal[irIndex[x]] = tempIr[idx++];
  }
}




int lastDp[20] = { -1};


pegVar getPeg(boolean isFirst) {
  getIrVal();

  for (int x = 0; x < 20; x++) {
    if (irVal[x] > irThres[x] + 50) {
      if (isFirst) {
        if (lastDp[x] == 1) continue;
      }
      else {
        if (lastDp[x] == 1) continue;
        lastDp[x] = 1;
      }
      Serial.println(String(x) + "0");
      return {x, 0};
    }
    else if (irVal[x] < irThres[x] - 50) {
      if (isFirst) {
        if (lastDp[x] == 1) continue;
      }
      else {
        if (lastDp[x] == 1) continue;
        lastDp[x] = 1;
      }
      Serial.println(String(x) + "1");
      return {x, 1};
    }
    else {
      lastDp[x] = -1;
    }
  }
  return { -1, 0};
}

void delayTimer(long delayTime) {
  unsigned static long timer = millis();
  while (millis() - timer < delayTime) {
    // wait
  }
}

// Function Prototype needed for C++ if defined after usage
void litNeo(int ledNo, uint32_t color);
void pegLight(int ledNo, boolean hand);


String Course_1 = "Beginner";
String Course_2 = "Inter Mediate";
String Course_3 = "Complex";
String curCourse = "Select Preset";
String lastCourse = ""; // Track changes to avoid unnecessary clearing



float Time = 0.00;
int Score = 0;

String lastMode = ""; // <-- NEW: tracks current display mode to detect transitions


void setup() {
  Serial.begin(115200);

  setup_wifi();

  client.setServer(mqtt_server, 1883);
  client.setCallback(callback);


  Serial.println("Started");
  // NeoPixel Init
  strip.begin();
  strip.setBrightness(20);
  strip.show(); // Initialize all pixels to 'off'
  Serial.println("SP1");
  preferences.begin("my-app", false);



  pinMode(buzPin, OUTPUT);

  if (!mcp.begin_I2C(0x20)) {
    Serial.println("Error: Chip not found. Did you fix your 1k resistors yet?");
    while (!mcp.begin_I2C(0x20)) {
      Serial.println("Retrying.. MCP");
      delay(500);
    }
  }
  else {
    Serial.println("MCP INIT SUCCESSFULLY");
  }

  for (int x = 6; x < 14; x++) {
    mcp.pinMode(x, INPUT_PULLUP);
  }


  HUB75_I2S_CFG mxconfig(PANEL_RES_X, PANEL_RES_Y, PANEL_CHAIN);

  dma_display = new MatrixPanel_I2S_DMA(mxconfig);
  dma_display->begin();
  dma_display->setBrightness8(200);
  dma_display->clearScreen();

  // Basic Colors
  myBLACK   = dma_display->color565(0, 0, 0);
  myWHITE   = dma_display->color565(255, 255, 255);
  myRED     = dma_display->color565(255, 0, 0);
  myGREEN   = dma_display->color565(0, 255, 0);
  myBLUE    = dma_display->color565(0, 0, 255);

  // Requested Mixed Colors
  myCYAN    = dma_display->color565(0, 255, 255);   // Green + Blue
  myMAGENTA = dma_display->color565(255, 0, 255);   // Red + Blue
  myYELLOW  = dma_display->color565(255, 255, 0);   // Red + Green
  myTEAL    = dma_display->color565(0, 128, 128);   // Darker Cyan
  myORANGE  = dma_display->color565(255, 165, 0);   // Red + half Green
  myPURPLE  = dma_display->color565(128, 0, 128);   // Half Red + half Blue


  pegLight(ledIDX[0], right);

  isStart = false;




  // Bus A: Default S3 I2C pins (SDA=8, SCL=9)
  Wire.begin(8, 9);
  Wire.setClock(100000);

  // Bus B: Using your requested pins (SDA=6, SCL=7)
  Wire1.begin(7, 6);
  Wire1.setClock(100000);

  // Initialize Bus A
  for (int i = 0; i < 4; i++) {
    if (!adsBusA[i].begin(addrA[i], &Wire)) {
      Serial.print("Err A: 0x"); Serial.println(addrA[i], HEX);
    } else {
      adsBusA[i].setGain(GAIN_ONE);
    }
  }

  // Initialize Bus B
  if (!adsBusB.begin(addrB, &Wire1)) {
    Serial.println("Err B: 0x48 (Check pins 6 & 7)");
  } else {
    adsBusB.setGain(GAIN_ONE);
  }


  Serial.println("Getting Ir thresshold");
  for (int x = 0; x < 10; x++) {
    getIrVal();
    delay(10);
  }

  for (int x = 0; x < 20; x++) {
    irThres[x] = irVal[x];
  }
  Serial.println("Threshold received");


  pinMode(16, INPUT_PULLUP);
  pinMode(17, INPUT_PULLUP);


  strip.clear();
  strip.show();


  if (!client.connected()) {
    reconnect();
  }


  String curAddr = "";
  curAddr = preferences.getString("session_id", "");

  if (curAddr != "") {
    String tmp = "{\"type\":\"session_end\",\"session_id\":\"";
    tmp += curAddr;
    tmp += "\",\"final_score\":\"";
    tmp += String(curScore);
    tmp += "\",\"wrong\":\"0\",\"correct\":\"2\"";
    tmp += ",\"time\":\"";
    tmp += String(Time);
    tmp += "\"}";
    Serial.println("DEBUGGGGGG");
    Serial.println(tmp);
    client.publish("devices/pegboard_2/1234/status", tmp.c_str() , 1);
  }

  preferences.getString("session_id", "");

  // Draw the initial screen (showUpdate handles mode selection)
  showUpdate();
}

unsigned static long timerDis = 0;
unsigned static long disRefresh = 0;
int levelIdx = 0;

long long int pauseStart = 0;
long long int pauseEnd = 0;


void loop() {

  if (!client.connected()) {
    reconnect();
  }

  if (Serial.available()) {
    String tmpIncoming = Serial.readString();
    tmpIncoming.trim();

    if (tmpIncoming == "Started") {
      isStartGame = true;
    }
    else if (tmpIncoming == "online") {
      isApp = true;
    }
    else if (tmpIncoming == "offline") {
      isApp = false;
    }


    if (isApp) {
      String tmp = "{\"type\": \"board_mode\", \"session_id\":\""  + sessionId  + "\", \"mode\": \"online\"}";
      client.publish("devices/pegboard_2/1234/status", tmp.c_str() , 1);
    }
    else {
      String tmp = "{\"type\": \"board_mode\", \"session_id\":\""  + sessionId  + "\", \"mode\": \"offline\"}";
      client.publish("devices/pegboard_2/1234/status", tmp.c_str() , 1);
    }
  }

  if (isModeBtn()) {
    if (!isApp) {
      isApp = true;
      if (isApp) {
        String tmp = "{\"type\": \"board_mode\", \"session_id\":\""  + sessionId  + "\", \"mode\": \"online\"}";
        client.publish("devices/pegboard_2/1234/status", tmp.c_str() , 1);
      }
      else {
        String tmp = "{\"type\": \"board_mode\", \"session_id\":\""  + sessionId  + "\", \"mode\": \"offline\"}";
        client.publish("devices/pegboard_2/1234/status", tmp.c_str() , 1);
      }
    }

  }
  else {
    if (isApp) {
      isApp = false;
      if (isApp) {
        String tmp = "{\"type\": \"board_mode\", \"session_id\":\""  + sessionId  + "\", \"mode\": \"online\"}";
        client.publish("devices/pegboard_2/1234/status", tmp.c_str() , 1);
      }
      else {
        String tmp = "{\"type\": \"board_mode\", \"session_id\":\""  + sessionId  + "\", \"mode\": \"offline\"}";
        client.publish("devices/pegboard_2/1234/status", tmp.c_str() , 1);
      }
    }
  }


  if (isRst()) {
    Serial.println("ESP-RESTARTING....");
    ESP.restart();
  }


  if (!isApp) {
    if (isStartedBtn() && !isStartGame) {
      isStartGame = true;
      delay(400);
    }

    if (isBeginnerBtn() && !isGameRunning) {
      memcpy(runningPreset, beginnerPreset, sizeof(beginnerPreset));
      curCourse = Course_1;
      Time = 0;
      Score = 0;
      curSize = sizeof(beginnerPreset) / sizeof(beginnerPreset[0]);
      isGameEnd = false; // dismiss offline results screen when new course is selected
      delay(200);
    }

    if (isInterBtn() && !isGameRunning) {
      memcpy(runningPreset, interPreset, sizeof(interPreset));
      curCourse = Course_2;
      Time = 0;
      Score = 0;
      curSize = sizeof(interPreset) / sizeof(interPreset[0]);
      isGameEnd = false; // dismiss offline results screen when new course is selected
      delay(200);
    }
  }


  if (isStartGame) {
    Serial.println("Started");
    isStart = true;
    curScore = 0;
    Score = 0;
    Time = 0;
    curCorrect = 0;
    curWrong = 0;
    lastPeg = { -1, false};
    isPause = false;
    isGameEnd = false; // <-- NEW: reset game-end flag when a new game starts
    if (isApp) {
      memcpy(runningPreset, customPreset, sizeof(customPreset));
      String tmp = "{\"type\": \"session_started\", \"session_id\":\""  + sessionId  + "\"}";
      client.publish("devices/pegboard_2/1234/status", tmp.c_str() , 1);
    }

    isStartGame = false;
    startTime = millis();
    isGameRunning = true;
  }

  if (isStart) {


    if (isPauseBtn() || isPauseApp) {
      if (!isPause) {
        String tmp = "{\"type\": \"pause_game\", \"session_id\":\""  + sessionId  + "\"}";
        client.publish("devices/pegboard_2/1234/status", tmp.c_str() , 1);
        pauseStart = millis();
      }
      else {
        pauseEnd = millis();
        String tmp = "{\"type\": \"resume_game\", \"session_id\":\""  + sessionId  + "\"}";
        client.publish("devices/pegboard_2/1234/status", tmp.c_str() , 1);
        startTime += abs(pauseStart - pauseEnd);

      }
      isPause = !isPause;
      delay(400);
      isPauseApp = false;
    }

    if (isPause) {

    }
    else {

      pegVar curPeg = getPeg(true);
      if (levelIdx == curSize) {
        if (isApp) {
          String tmp = "{\"type\":\"session_end\",\"session_id\":\"";
          tmp += sessionId;
          tmp += "\",\"score\":\"";
          tmp += String(curScore);
          tmp += "\",\"correct\":\"";
          tmp += String(curCorrect);
          tmp += "\",\"wrong\":\"";
          tmp += String(curWrong);
          tmp += "\"";
          tmp += ",\"time\":\"";
          tmp += String(Time);
          tmp += "\"}";
          Serial.println("DEBUGGGGGG");
          Serial.println(tmp);
          client.publish("devices/pegboard_2/1234/status", tmp.c_str() , 1);

          preferences.putString("session_id", "");
        }

        Serial.println("Done");

        isStart = false;
        levelIdx = 0;
        strip.clear();
        strip.show();

        isGameRunning = false;
        isGameEnd = true;     // signal that the game just ended normally
        gameEndTime = millis(); // start the 5-second app-mode timer

      }


      if (isStart) {

        pegLight(ledIDX[runningPreset[levelIdx].ledNo], runningPreset[levelIdx].hand);

        if (curPeg.ledNo != lastPeg.ledNo) {
          if (curPeg.ledNo != -1) {
            delay(100);
            curPeg = getPeg(false);
            if (curPeg.ledNo == runningPreset[levelIdx].ledNo && curPeg.hand == runningPreset[levelIdx].hand) {
              curScore++;
              levelIdx++;
              lastPeg = curPeg;
              Serial.println("Score: " + String(curScore));
              curCorrect++;
              Score = curScore;
              if (isApp)
                sendLive(curScore, curCorrect, curWrong);

            }
            else if (curPeg.ledNo == runningPreset[levelIdx].ledNo && curPeg.hand != runningPreset[levelIdx].hand) {
              curScore--;
              levelIdx++;
              curWrong++;
              lastPeg = curPeg;
              Score = curScore;
              Serial.println("Score: " + String(curScore));
              if (isApp)
                sendLive(curScore, curCorrect, curWrong);
            }

            else {
              curScore--;
              curWrong++;
              lastPeg = curPeg;
              Score = curScore;
              Serial.println("Score: " + String(curScore));
              if (isApp)
                sendLive(curScore, curCorrect, curWrong);
            }
          }
        }
        updateDis();
      }

    }


    if (isStartedBtn() || isAppEnd) {
      if (isApp) {
        String tmp = "{\"type\":\"session_end\",\"session_id\":\"";
        tmp += sessionId;
        tmp += "\",\"score\":\"";
        tmp += String(curScore);
        tmp += "\",\"correct\":\"";
        tmp += String(curCorrect);
        tmp += "\",\"wrong\":\"";
        tmp += String(curWrong);
        tmp += "\"";
        tmp += ",\"time\":\"";
        tmp += String(Time);
        tmp += "\"}";
        Serial.println("DEBUGGGGGG");
        Serial.println(tmp);
        client.publish("devices/pegboard_2/1234/status", tmp.c_str() , 1);

        preferences.putString("session_id", "");
      }

      Serial.println("Done");

      isStart = false;
      levelIdx = 0;
      strip.clear();
      strip.show();

      isGameRunning = false;
      isGameEnd = true;       // signal that the game just ended (manually stopped)
      gameEndTime = millis(); // start the 5-second app-mode timer
      Score = curScore - curSize;
      delay(800);
      isAppEnd = false;
    }

  }


  if (millis() - timer > 40000 && !isDisconnect) {
    isDisconnect = true;
    isOnline = false;
    String tmp = "{\"type\": \"timeout\", \"session_id\":\""  + sessionId  + "\"}";
    client.publish("devices/pegboard_2/1234/status", tmp.c_str() , 1);
  }

  if (isBtn()) {
    String tmp = "{\"type\":\"session_end\",\"session_id\":\"";
    tmp += sessionId;
    tmp += "\",\"final_score\":\"";
    tmp += String(curScore);
    tmp += "\",\"wrong\":\"0\",\"correct\":\"2\"}";
    Serial.println("DEBUGGGGGG");
    Serial.println(tmp);
    client.publish("devices/pegboard_2/1234/status", tmp.c_str() , 1);
    delay(500);
  }


  if (millis() - disRefresh > 100) {
    showUpdate();
    disRefresh = millis();
  }

  client.loop();

}

void updateDis() {
  Time = (millis() - startTime) / 1000.00;
}


void pegLight(int ledNo, int hand) {
  if (hand == left) {
    // Blue
    litNeo(ledNo, strip.Color(255, 0, 0));
  }
  else {
    // Red
    litNeo(ledNo, strip.Color(0, 0, 255));
  }
}

void litNeo(int ledNo, uint32_t color) {
  // Clear all LEDs
  for (int x = 0; x < NUM_LEDS; x++) {
    strip.setPixelColor(x, 0); // 0 is Black/Off
  }

  // Light up the specific block
  for (int x = ledNo * 16; x < ledNo * 16 + 16; x++) {
    strip.setPixelColor(x, color);
  }
  strip.show();
}


void stipClear() {
  for (int i = 0; i < 300; i++) {
    strip.setPixelColor(i, strip.Color(0, 0, 0));
    strip.show();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// DISPLAY HELPER: Clears only the text area before printing to avoid ghosting
// ─────────────────────────────────────────────────────────────────────────────
void drawText(int x, int y, String text, uint16_t color) {
  int width = text.length() * 6; // Standard font: 6px per character
  dma_display->fillRect(x, y, width, 8, myBLACK);
  dma_display->setCursor(x, y);
  dma_display->setTextColor(color);
  dma_display->print(text);
}

// ─────────────────────────────────────────────────────────────────────────────
// DISPLAY HELPER: Draws curCourse centered in a 2-line area starting at yStart.
// If the name fits on one line (≤10 chars) it centers it; otherwise it splits
// at the nearest space to the middle (or hard-splits if no space exists) and
// centers each line independently.  Clears the 18px area before drawing.
// ─────────────────────────────────────────────────────────────────────────────
void drawCenteredCourse(int yStart, uint16_t color) {
  const int maxChars = 10;          // floor(64px / 6px per char)
  const int lineH    = 10;          // 8px glyph + 2px gap between lines

  dma_display->fillRect(0, yStart, 64, 18, myBLACK);
  dma_display->setTextColor(color);

  if ((int)curCourse.length() <= maxChars) {
    // ── Single line, centered ────────────────────────────────────────────────
    int w = curCourse.length() * 6;
    dma_display->setCursor((64 - w) / 2, yStart + 4); // +4 vertically centers in 18px
    dma_display->print(curCourse);

  } else {
    // ── Two lines needed ─────────────────────────────────────────────────────
    // Find the space closest to the middle of the string
    int len      = curCourse.length();
    int mid      = len / 2;
    int splitIdx = -1;

    for (int i = 0; i <= mid; i++) {
      if (mid - i >= 0 && curCourse.charAt(mid - i) == ' ') { splitIdx = mid - i; break; }
      if (mid + i < len && curCourse.charAt(mid + i) == ' ') { splitIdx = mid + i; break; }
    }

    String line1, line2;
    if (splitIdx >= 0) {
      line1 = curCourse.substring(0, splitIdx);          // before the space
      line2 = curCourse.substring(splitIdx + 1);         // after the space
    } else {
      line1 = curCourse.substring(0, maxChars);          // hard split at max width
      line2 = curCourse.substring(maxChars);
    }

    // Truncate each line so it never overflows the panel
    if ((int)line1.length() > maxChars) line1 = line1.substring(0, maxChars);
    if ((int)line2.length() > maxChars) line2 = line2.substring(0, maxChars);

    // Draw line 1 centered
    int w1 = line1.length() * 6;
    dma_display->setCursor((64 - w1) / 2, yStart);
    dma_display->print(line1);

    // Draw line 2 centered
    int w2 = line2.length() * 6;
    dma_display->setCursor((64 - w2) / 2, yStart + lineH);
    dma_display->print(line2);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SCREEN: Shown when NOT in app mode and no game is running (pick difficulty)
// ─────────────────────────────────────────────────────────────────────────────
void soloMode() {
  drawText(9,  1,  "DUONAMIC",   myGREEN);
  drawText(11, 9,  "NextPeg",    myGREEN);
  drawText(6,  18, "Solo Mode",  myORANGE);
  drawText(1,  28, "Select",     myCYAN);
  drawText(40, 28, "Your",       myCYAN);
  drawText(2,  36, "Difficulty", myCYAN);
  drawText(1,  46, "Or",         myRED);
  drawText(14, 46, "Switch",     myYELLOW);
  drawText(52, 46, "to",         myYELLOW);
  drawText(1,  56, "Paired",     myYELLOW);
  drawText(40, 56, "Mode",       myYELLOW);
}

// ─────────────────────────────────────────────────────────────────────────────
// SCREEN: Shown when in app (paired) mode, waiting for a route to be loaded
// ─────────────────────────────────────────────────────────────────────────────
void pairedMode() {
  drawText(9,  1,  "DUONAMIC",   myGREEN);
  drawText(11, 9,  "NextPeg",    myGREEN);
  drawText(1,  18, "Paired",     myORANGE);
  drawText(40, 18, "Mode",       myORANGE);
  drawText(8,  28, "Scan and",   myCYAN);
  drawText(2,  36, "Load Route", myCYAN);
  drawText(1,  46, "Or",         myRED);
  drawText(14, 46, "Switch",     myYELLOW);
  drawText(52, 46, "to",         myYELLOW);
  drawText(6,  56, "Solo Mode",  myYELLOW);
}

// ─────────────────────────────────────────────────────────────────────────────
// SCREEN: A route/course is selected, waiting for the player to press Start
// ─────────────────────────────────────────────────────────────────────────────
void routeSelectedMode() {
  drawText(9,  1,  "DUONAMIC",   myGREEN);
  drawText(11, 9,  "NextPeg",    myGREEN);

  // Course name — centered & wrapping, redrawn only when it changes
  if (curCourse != lastCourse) {
    drawCenteredCourse(19, myORANGE); // 19..37 sits neatly between NextPeg (y=9) and Push Start (y=40)
    lastCourse = curCourse;
  }

  drawText(2,  40, "Push Start", myCYAN);
  drawText(12, 50, "To Play",    myCYAN);
}

// ─────────────────────────────────────────────────────────────────────────────
// SCREEN: Active gameplay — shows course name, live time, and live score
// ─────────────────────────────────────────────────────────────────────────────
void playMode() {
  drawText(9,  1,  "DUONAMIC", myGREEN);
  drawText(11, 9,  "NextPeg",  myGREEN);

  // ── Course name — centered & wrapping, redrawn only when it changes ────────
  // Area: y=17 to y=34 (18px = 2 text lines) between NextPeg and TIME row
  if (curCourse != lastCourse) {
    drawCenteredCourse(17, myYELLOW);
    lastCourse = curCourse;
  }

  // ── TIME row — label shrinks to "T" when value needs more than 4 chars ─────
  // "99.9" = 4 chars (fits with "TIME"); "100.0" = 5 chars (needs "T")
  String timeStr   = String(Time, 1);
  String timeLabel = (timeStr.length() > 4) ? "T" : "TIME";
  int tColonX      = 1 + (int)timeLabel.length() * 6 + 1; // 1px gap after label
  int tValueX      = tColonX + 7;                          // 6px colon + 1px gap

  dma_display->fillRect(0, 35, 64, 8, myBLACK);
  drawText(1,       35, timeLabel, myRED);
  drawText(tColonX, 35, ":",       myGREEN);
  drawText(tValueX, 35, timeStr,   myORANGE);

  // ── SCORE row — label shrinks to "S" when value needs more than 4 chars ────
  // "9999" / "-999" = 4 chars (fits with "SCORE"); 5+ chars needs "S"
  String scoreStr   = String(Score);
  String scoreLabel = (scoreStr.length() > 4) ? "S" : "SCORE";
  int sColonX       = 1 + (int)scoreLabel.length() * 6 + 1;
  int sValueX       = sColonX + 7;

  dma_display->fillRect(0, 50, 64, 8, myBLACK);
  drawText(1,       50, scoreLabel, myRED);
  drawText(sColonX, 50, ":",        myGREEN);
  drawText(sValueX, 50, scoreStr,   myORANGE);
}

// ─────────────────────────────────────────────────────────────────────────────
// SCREEN: Shown after a game completes (results uploaded confirmation)
// ─────────────────────────────────────────────────────────────────────────────
void gameEndMode() {
  drawText(2,  1,  "Thanks For", myYELLOW);
  drawText(10, 10, "Playing!",   myYELLOW);
  drawText(12, 24, "Results",    myCYAN);
  drawText(8,  34, "Uploaded",   myCYAN);
  drawText(14, 44, "To Your",    myCYAN);
  drawText(12, 54, "Profile",    myCYAN);
}

// ─────────────────────────────────────────────────────────────────────────────
// MASTER DISPLAY UPDATER: Picks the right screen based on current game state.
// Clears the display only when switching between modes to prevent flicker.
//
// Post-game behaviour:
//   App mode    → "gameEnd"       : shows "Results Uploaded" for 5 s then auto-dismisses
//   Offline mode→ "offlineResult" : shows frozen Time & Score until a new course is picked
// ─────────────────────────────────────────────────────────────────────────────
void showUpdate() {
  dma_display->setTextSize(1);

  // Determine which screen should be active right now
  String currentMode = "";
  if (isGameRunning) {
    currentMode = "play";
  } else if (isGameEnd) {
    // App mode: timed "results uploaded" splash; Offline: frozen stats
    currentMode = isApp ? "gameEnd" : "offlineResult";
  } else if (curCourse != "Select Preset") {
    currentMode = "routeSelected";
  } else if (isApp) {
    currentMode = "paired";
  } else {
    currentMode = "solo";
  }

  // Only do a full clearScreen when transitioning between screens
  if (currentMode != lastMode) {
    dma_display->clearScreen();
    lastMode   = currentMode;
    lastCourse = ""; // force course name to redraw on the new blank screen
  }

  // Render the correct screen
  if (currentMode == "play") {
    playMode();

  } else if (currentMode == "gameEnd") {
    // App mode only — auto-dismiss after 5 seconds
    if (millis() - gameEndTime > 5000) {
      isGameEnd = false;   // clear the flag; next showUpdate call picks the right screen
      return;
    }
    gameEndMode();

  } else if (currentMode == "offlineResult") {
    // Offline mode — reuse playMode layout; Time & Score are frozen at game-end values.
    // Stays visible until the player picks a new course with the difficulty buttons.
    playMode();

  } else if (currentMode == "routeSelected") {
    routeSelectedMode();
  } else if (currentMode == "paired") {
    pairedMode();
  } else {
    soloMode();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Kept for backward compatibility — now delegates to showUpdate()
// ─────────────────────────────────────────────────────────────────────────────
void drawStaticUI() {
  showUpdate();
}

void setup_wifi() {
  delay(10);
  // We start by connecting to a WiFi network
  Serial.println();
  Serial.print("Connecting to ");
  Serial.println(ssid);

  WiFi.begin(ssid, password);

  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }

  Serial.println("");
  Serial.println("WiFi connected");
  Serial.println("IP address: ");
  Serial.println(WiFi.localIP());
  WiFi.setSleep(false);
  delay(3000);
}



void callback(char* topic, byte* message, unsigned int length) {


  Serial.print("Message arrived on topic: ");
  Serial.print(topic);
  Serial.print(". Message: ");
  String messageTemp;

  String incomingTopic = "";

  incomingTopic = topic;
  for (int i = 0; i < length; i++) {
    Serial.print((char)message[i]);
    messageTemp += (char)message[i];
  }
  Serial.println();



  if (incomingTopic == "devices/pegboard_2/1234/cmd") {
    Serial.println("CMD RECEIVED");
    JsonDocument doc;
    DeserializationError error = deserializeJson(doc, messageTemp);

    if (error) {
      Serial.print(F("deserializeJson() failed: "));
      Serial.println(error.f_str());
      return;
    }


    if (doc["type"] == "start_session") {
      const char* tmp1 = doc["session_id"];
      String myAddr = tmp1;
      Serial.println("Received Session _ID: " + myAddr);
      preferences.putString("session_id", myAddr);
    }



    if (doc["type"] == "start_session") {
      timer = millis();
      sessionId = "";
      const char* tmp = doc["session_id"];
      sessionId = tmp;
      Serial.println("Session ID: " + sessionId);
      isConnect = true;

      if (isApp) {
        String tmp = "{\"type\": \"board_mode\", \"session_id\":\""  + sessionId  + "\", \"mode\": \"online\"}";
        client.publish("devices/pegboard_2/1234/status", tmp.c_str() , 1);
      }
      else {
        String tmp = "{\"type\": \"board_mode\", \"session_id\":\""  + sessionId  + "\", \"mode\": \"offline\"}";
        client.publish("devices/pegboard_2/1234/status", tmp.c_str() , 1);
      }

    }



    if (isApp) {
      if (doc["type"] == "preset") {
        String sizeString = doc["preset_size"];
        curSize = sizeString.toInt();
        String presetName = doc["name"];
        curCourse = presetName;

        for (int x = 0; x < curSize; x++) {
          customPreset[x] = {doc["path"][x][0], doc["path"][x][1]};
        }


        if (curSize > 0) {
          String tmp = "{\"type\": \"preset_loaded\", \"session_id\":\""  + sessionId  + "\"}";
          client.publish("devices/pegboard_2/1234/status", tmp.c_str() , 1);
        }

        Serial.println("Preset Name: " + presetName);
        Serial.println("Preset Size:" + String(curSize));
        for (int x = 0; x < curSize; x++) {
          Serial.print("Led No: " + String(customPreset[x].ledNo));
          Serial.print("\t ");
          Serial.print("Hand: ");
          Serial.println((customPreset[x].hand == 1) ? "Right" : "Left");
        }
        Serial.println();
      }



      if (doc["type"] == "start_game") {
        isStartGame = true;
      }

      if (doc["type"] == "pause_game") {
        String tmp = "{\"type\": \"pause_game\", \"session_id\":\""  + sessionId  + "\"}";
        client.publish("devices/pegboard_2/1234/status", tmp.c_str() , 1);
        isPauseApp = true;
      }


      if (doc["type"] == "resume_game") {
        String tmp = "{\"type\": \"resume_game\", \"session_id\":\""  + sessionId  + "\"}";
        client.publish("devices/pegboard_2/1234/status", tmp.c_str() , 1);
        isPauseApp = true;
      }

      if (doc["type"] == "end_game") {
        isAppEnd = true;
      }

    }


  }




}


void sendLive(int score, int correct, int wrong) {
  String tmp = "{\"type\":\"score_update\",\"session_id\":\"";
  tmp += sessionId;
  tmp += "\",\"score\":\"";
  tmp += String(score);
  tmp += "\",\"correct\":\"";
  tmp += String(correct);
  tmp += "\",\"wrong\":\"";
  tmp += String(wrong);
  tmp += "\"}";
  Serial.println("DEBUGGGGGG");
  Serial.println(tmp);
  client.publish("devices/pegboard_2/1234/status", tmp.c_str() , 1);
}

void reconnect() {
  // Loop until we're reconnected
  while (!client.connected()) {
    Serial.print("Attempting MQTT connection...");
    // Attempt to connect
    if (client.connect("esp32-2123", "admin", "what@jack")) {
      Serial.println("connected");
      // Subscribe
      client.subscribe("devices/pegboard_2/1234/cmd", 1);
      client.subscribe("devices/pegboard_2/1234/status", 1);
    } else {
      Serial.print("failed, rc=");
      Serial.print(client.state());
      Serial.println(" try again in 5 seconds");
      // Wait 5 seconds before retrying
      delay(5000);
    }
  }
}