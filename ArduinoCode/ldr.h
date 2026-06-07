#ifndef LDR_H
#define LDR_H

#include <Arduino.h>

class LDR {
  private:
    int pin;
    int lastValue;

  public:
    // Constructor
    LDR(int analogPin);

    // Methoden
    int getLight();
    int getLastValue();

    // OPTIONEEL 
    bool isDark(int threshold);
    int getLightPercent();
};

#endif