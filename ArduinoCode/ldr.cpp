#include "LDR.h"

// Constructor
LDR::LDR(int analogPin) {
  pin = analogPin;
  lastValue = 0;
}

// Lees actuele lichtwaarde
int LDR::getLight() {
  lastValue = analogRead(pin);
  return lastValue;
}

// Geef laatste gemeten waarde terug
int LDR::getLastValue() {
  return lastValue;
}

// Optioneel

// Check of het donker is
bool LDR::isDark(int threshold) {
  return getLight() > threshold;
}

// Zet waarde om naar percentage
int LDR::getLightPercent() {
  int value = getLight();
  return map(value, 0, 1023, 0, 100);
}