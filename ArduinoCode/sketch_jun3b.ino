#include "lpp.h"
#include "Led.h"
#include <Arduino.h>
#include <printf.h>
#include <SPI.h>
#include <nRF24L01.h>   
#include "RF24.h"       
#include <Servo.h>

// --- Radio & Status Pins ---
#define LEDPIN 48        
#define NOACK_PIN 49     
#define CE_PIN 46       
#define CSN_PIN 47       

// --- Ultrasonic Sensor Pins ---
const int trigPin = 37; // Formerly ussGeluid
const int echoPin = 36; // Formerly ussOntvang

// --- Servo & Motor Pins ---
#define Servo_tandheugelPIN 3
#define Servo_sensorPIN 6
 
#define M1_IN1 30
#define M1_IN2 31
#define M1_IN3 32
#define M1_IN4 33
 
#define M2_IN1 22
#define M2_IN2 23
#define M2_IN3 24
#define M2_IN4 25

#define HALVEDRAAI 3644

// --- Actuator Objects ---
Led led;
int ledState = LOW;                   
Led nRF24Led;
Servo Servo_tandheugel;
Servo Servo_sensor;

// --- Radio Configuration ---
#define RF24_PAYLOAD_SIZE 32
#define AAAD_CUBESAT 3
#define AAAD_MODULE 4

RF24 radio(CE_PIN, CSN_PIN);
const uint8_t rf24_channel[] = {100, 105, 110, 115, 120}; 
const uint64_t addresses[] = { 0x4141414430LL, 0x4141414431LL, 0x4141414432LL, 0x4141414433LL, 0x4141414434LL, 0x4141414435LL };  
uint8_t txData[RF24_PAYLOAD_SIZE];
uint8_t rxData[RF24_PAYLOAD_SIZE];
uint8_t bytes;

// --- Global Variables ---
long duration;
float distance; 
unsigned long previousMillis = 0;
const long interval = 4000; // 4 second telemetry interval

int currentCommand = 0; // Replaces the string 'command' logic

// Stepper half-step sequence
const int halfstap[8][4] = {
  { 1, 0, 0, 0 },
  { 1, 1, 0, 0 },
  { 0, 1, 0, 0 },
  { 0, 1, 1, 0 },
  { 0, 0, 1, 0 },
  { 0, 0, 1, 1 },
  { 0, 0, 0, 1 },
  { 1, 0, 0, 1 }
};

// --- Helper Functions ---
void printHex2(unsigned v) {
    Serial.print("0123456789ABCDEF"[v>>4]);
    Serial.print("0123456789ABCDEF"[v&0xF]);
}

// Forward declarations for mechanical functions
void Sensor_uitklappen();
void Afstand_meten();
void Sensor_inklappen();
void Vlag_uitschuiven();
void Vlag_planten();
void Systeem_inschuiven();
void draaiMotoren();
void zetMotorenUit();


void setup() {
  Serial.begin(9600);
  Serial.println("\n\nnRF24 AAAd Lander Application Started!\n");

  // Setup LEDs
  led.begin(LEDPIN);
  led.setState(ledState);
  nRF24Led.begin(NOACK_PIN);
  nRF24Led.setState(LOW);

  // Setup Sensor & Motor Pins
  pinMode(trigPin, OUTPUT); 
  pinMode(echoPin, INPUT); 
  pinMode(M1_IN1, OUTPUT); pinMode(M1_IN2, OUTPUT); pinMode(M1_IN3, OUTPUT); pinMode(M1_IN4, OUTPUT);
  pinMode(M2_IN1, OUTPUT); pinMode(M2_IN2, OUTPUT); pinMode(M2_IN3, OUTPUT); pinMode(M2_IN4, OUTPUT);

  zetMotorenUit();

  // Setup Servos
  Servo_tandheugel.attach(Servo_tandheugelPIN);
  Servo_sensor.attach(Servo_sensorPIN);
  Servo_tandheugel.write(140);
  Servo_sensor.write(90); 
  delay(1000);

  // Activate Radio
  printf_begin();
  SPI.begin();
  radio.begin();                     
  radio.setAddressWidth(5);          
  radio.setRetries(15,15);           
  radio.setPayloadSize(RF24_PAYLOAD_SIZE);
  radio.setPALevel(RF24_PA_HIGH,1);  
  radio.setDataRate(RF24_250KBPS);   
  radio.setChannel(rf24_channel[AAAD_CUBESAT]);
  radio.openWritingPipe(addresses[AAAD_MODULE]);
  radio.openReadingPipe(1, addresses[AAAD_MODULE]);
  
  Serial.println("\nnRF24 Setup Initialized");
  radio.printDetails();
  delay(500);

  radio.startListening();
  Serial.println("Wacht op instructie...");
}


void loop() {
  unsigned long currentMillis = millis();

  // --- 1. Automatic Telemetry (Every 4 Seconds) ---
  if (currentMillis - previousMillis >= interval) {
    previousMillis = currentMillis;

    digitalWrite(trigPin, LOW);
    delayMicroseconds(2);
    digitalWrite(trigPin, HIGH);
    delayMicroseconds(10);
    digitalWrite(trigPin, LOW);
    
    duration = pulseIn(echoPin, HIGH);
    int telemetryDistance = duration * 0.34 / 2; 

    unsigned long timeStamp = millis() / 1000;
    uint8_t cursor = 0;

    txData[cursor++] = 1;             
    txData[cursor++] = LPP_UNIXTIME;   
    txData[cursor++] = timeStamp >> 24;
    txData[cursor++] = timeStamp >> 16;
    txData[cursor++] = timeStamp >> 8;
    txData[cursor++] = timeStamp;

    txData[cursor++] = 2;          
    txData[cursor++] = LPP_DISTANCE;         
    txData[cursor++] = telemetryDistance >> 8;  
    txData[cursor++] = telemetryDistance & 0xFF;
    
    while (cursor < RF24_PAYLOAD_SIZE) { 
      txData[cursor++] = 0;
    }

    radio.stopListening();  
    if (radio.write(&txData, sizeof(txData))) {
      nRF24Led.setState(LOW); 
    } else {
      nRF24Led.setState(HIGH); 
    }
    radio.startListening(); 
  }

  // --- 2. Radio Listening & Command Parsing ---
  if (radio.available()) {     
    while (radio.available()) { 
        bytes = radio.getPayloadSize();
        radio.read(rxData, bytes); 
    }
    
    Serial.print("\nrxData: ");
    for (size_t i=0; i<RF24_PAYLOAD_SIZE; ++i) {
      if (i != 0) Serial.print(" ");
      printHex2(rxData[i]);
    }
    Serial.println();
    
    // Combined LPP Command Parsing
    if (rxData[0] == 1 && rxData[1] == LPP_DIGITAL_OUTPUT) { 
      
      // 1. Existing LED Control 
      if (rxData[2] == 0xFF) { 
        led.setState(HIGH); 
      }
      else if (rxData[2] == 0x7F) { 
        led.setState(LOW); 
      }
      
      // 2. Mechanical Commands (1 through 6 from your JS)
      else if (rxData[2] >= 1 && rxData[2] <= 6) {
        currentCommand = rxData[2]; 
        
        Serial.print("Commando ontvangen via LPP: ");
        Serial.println(currentCommand);
      }
    }
  }

  // --- 3. Execute Mechanical Commands ---
  if (currentCommand != 0) {
    switch (currentCommand) {
      case 1: 
        Sensor_uitklappen();
        break;
      case 2: // Replaces "START_METING"
        Afstand_meten();
        break;
      case 3: // Replaces "SENSOR_INKLAPPEN"
        Sensor_inklappen();
        break;
      case 4: // Replaces "VLAG_UITSCHUIVEN"
        Vlag_uitschuiven();
        break;
      case 5: // Replaces "VLAG_PLANTEN"
        Vlag_planten();
        break;
      case 6: // Replaces "SYSTEEM_INSCHUIVEN"
        Systeem_inschuiven();
        break;
      default:
        Serial.println("Unknown command received.");
        break;
    }
    currentCommand = 0; // Reset command after execution
  }
}

// --- Mechanical Functions ---

void Sensor_uitklappen() {
  Serial.println("Sensor uitklappen");
  Serial.println("Servo naar 90 graden");
  Servo_sensor.write(0);
  delay(1000);
}
 
void Afstand_meten() {
  Serial.println("Meting gestart via commando");
  for (int i = 0; i < 5; i++) {
    digitalWrite(trigPin, LOW);
    delayMicroseconds(2);
    digitalWrite(trigPin, HIGH);
    delayMicroseconds(10);
    digitalWrite(trigPin, LOW);
 
    duration = pulseIn(echoPin, HIGH);
    distance = (duration * 0.0343) / 2;
 
    Serial.print("Meting "); Serial.print(i + 1); Serial.print(": ");
    Serial.print(distance); Serial.println(" cm");
    delay(500);
  }
}
 
void Sensor_inklappen() {
  Serial.println("Sensor inklappen");
  Serial.println("Servo naar 50 graden");
  Servo_sensor.write(90);
  delay(1000);
}
 
void Vlag_uitschuiven() {
  Serial.println("Vlag uitschuiven");
  Servo_tandheugel.write(10);
  delay(1000);
}
 
void Vlag_planten() {
  Serial.println("Vlag planten");
  draaiMotoren();
}
 
void Systeem_inschuiven() {
  Serial.println("Systeem inschuiven");
  Servo_tandheugel.write(140);
  delay(1000);
  Serial.println("TADAAAA");
}
 
void draaiMotoren() {
  for (int s = 0; s < HALVEDRAAI; s++) {
    int faseMotor1 = s % 8;
    int faseMotor2 = 7 - (s % 8);
 
    digitalWrite(M1_IN1, halfstap[faseMotor1][0]);
    digitalWrite(M1_IN2, halfstap[faseMotor1][1]);
    digitalWrite(M1_IN3, halfstap[faseMotor1][2]);
    digitalWrite(M1_IN4, halfstap[faseMotor1][3]);
 
    digitalWrite(M2_IN1, halfstap[faseMotor2][0]);
    digitalWrite(M2_IN2, halfstap[faseMotor2][1]);
    digitalWrite(M2_IN3, halfstap[faseMotor2][2]);
    digitalWrite(M2_IN4, halfstap[faseMotor2][3]);
 
    delay(2);
  }
  zetMotorenUit();
}
 
void zetMotorenUit() {
  digitalWrite(M1_IN1, LOW);
  digitalWrite(M1_IN2, LOW);
  digitalWrite(M1_IN3, LOW);
  digitalWrite(M1_IN4, LOW);
 
  digitalWrite(M2_IN1, LOW);
  digitalWrite(M2_IN2, LOW);
  digitalWrite(M2_IN3, LOW);
  digitalWrite(M2_IN4, LOW);
}
