#include <Stepper.h>

// ---------- Pins ----------
const int S1 = 9, S2 = 10;                 // solenoid transistors
const int COIL_PINS[] = {4, 5, 6, 7};      // ULN2003 IN1-IN4
const int STEPS_PER_TURN = 2048;           // one full turn of the flap
Stepper flap(STEPS_PER_TURN, 4, 6, 5, 7);  // IN1, IN3, IN2, IN4 (this order matters)

// ---------- Limits ----------
const unsigned int PULSE_MIN_MS = 20;      // solenoid pulses are always kept
const unsigned int PULSE_MAX_MS = 150;     // inside 20–150 ms

// ---------- Flap speed ----------
const int FLAP_RPM = 15;                   // 15 is the upper limit for this motor (one turn = 4 s)
                                           // lower it (e.g. 8) for a slower, heavier sweep

// ---------- Rhythms ----------
// One hit = which solenoid (1 or 2), how long it is powered, and the pause after it.
struct Hit {
  byte solenoid;
  unsigned int pulseMs;     // 20–150
  unsigned int gapMs;       // silence after the hit
};

// 's' standalone: one firm, single statement
const Hit STANDALONE_HITS[] = {
  {1, 120, 0},
};

// 'd' double: a steady pair (1 then 2), repeated four times like a slow march.
// Every pair is identical on purpose: regular, even, predictable.
// Copy or delete a pair of rows to make it longer or shorter.
const Hit DOUBLE_HITS[] = {
  {1, 60, 120},  {2, 60, 380},     // pair 1
  {1, 60, 120},  {2, 60, 380},     // pair 2
  {1, 60, 120},  {2, 60, 380},     // pair 3
  {1, 60, 120},  {2, 60, 0},       // pair 4
};

// 'p' particle: jarring and off-beat. Light ticks (20–25 ms) are interrupted by
// hard accents (90–110 ms), and no two pauses are the same length, so it never
// settles into a pulse.
const Hit PARTICLE_HITS[] = {
  {1,  25,  60},     // tick
  {1,  25, 190},     // tick, then hang
  {2,  90,  45},     // ACCENT, straight into…
  {1,  20,  45},     // tick
  {2,  20, 310},     // tick, long gap
  {2,  25,  95},     // tick, early
  {1, 110, 150},     // ACCENT
  {2,  20,  40},     // three fast ticks
  {1,  20,  40},
  {2,  20, 230},
  {1,  60,   0},     // last hit lands late
};

// Steps turned after the rhythm (2048 = one full turn, negative = other direction, 0 = no move)
const int STANDALONE_STEPS = STEPS_PER_TURN / 2;    // half turn
const int DOUBLE_STEPS     = STEPS_PER_TURN;        // full turn
const int PARTICLE_STEPS   = -STEPS_PER_TURN / 4;   // quarter turn back

#define COUNT(a) (sizeof(a) / sizeof(a[0]))


// DCmotor cools down
void restCoils() {
  for (int i = 0; i < 4; i++) digitalWrite(COIL_PINS[i], LOW);
}

// One solenoid pulse, always limited to 20–150 ms so the coil cannot stay on.
void hit(byte solenoid, unsigned int pulseMs) {
  int pin = (solenoid == 2) ? S2 : S1;
  pulseMs = constrain(pulseMs, PULSE_MIN_MS, PULSE_MAX_MS);

  digitalWrite(pin, HIGH);
  delay(pulseMs);
  digitalWrite(pin, LOW);
}

void play(const Hit hits[], byte count, int steps) {
  for (byte i = 0; i < count; i++) {
    hit(hits[i].solenoid, hits[i].pulseMs);
    delay(hits[i].gapMs);
  }

  if (steps != 0) {
    flap.step(steps);                      // waits here until the turn is done
    restCoils();                           // turn finished: coils off to stay cool
  }
}


void setup() {
  pinMode(S1, OUTPUT);
  pinMode(S2, OUTPUT);
  for (int i = 0; i < 4; i++) pinMode(COIL_PINS[i], OUTPUT);

  digitalWrite(S1, LOW);
  digitalWrite(S2, LOW);
  flap.setSpeed(FLAP_RPM);
  restCoils();

  Serial.begin(9600);
}


void loop() {
  if (Serial.available() == 0) return;

  char letter = Serial.read();

  switch (letter) {
    case 's': play(STANDALONE_HITS, COUNT(STANDALONE_HITS), STANDALONE_STEPS); break;
    case 'd': play(DOUBLE_HITS,     COUNT(DOUBLE_HITS),     DOUBLE_STEPS);     break;
    case 'p': play(PARTICLE_HITS,   COUNT(PARTICLE_HITS),   PARTICLE_STEPS);   break;
    default:  return;                      // anything else (including Enter) is ignored
  }

  // Letters that arrived while the rhythm was playing are thrown away,
  // so rhythms never pile up and play late.
  while (Serial.available() > 0) Serial.read();
}
