"""
Fake PLC Simulator for MQTT Practice
=====================================
Simulates an autoclave cure cycle publishing TC temperatures,
pressure, vacuum, and cure status to an MQTT broker.

Usage:
  1. Start Mosquitto broker: mosquitto
  2. Run this script: python fake_plc.py
  3. Monitor output: mosquitto_sub -h localhost -t "autoclave/#" -v

The cycle runs through 4 phases on a loop:
  - Ramp up (2 min)  → heats from 72F to 350F
  - Hold (4 min)     → holds at 350F
  - Cool down (2 min) → cools back to 72F
  - Idle (30 sec)    → pause before next cycle
"""

import paho.mqtt.client as mqtt
import time
import random

# ============================================
# CONFIG
# ============================================
BROKER_HOST = 'localhost'
BROKER_PORT = 1883
AUTOCLAVE_ID = '1'
NUM_TCS = 12

# Cycle timing (seconds) — accelerated for practice
RAMP_DURATION = 120    # 2 minutes
HOLD_DURATION = 240    # 4 minutes
COOL_DURATION = 120    # 2 minutes
IDLE_DURATION = 30     # 30 seconds

TARGET_TEMP = 350.0    # degrees F
ROOM_TEMP = 72.0
TARGET_PRESSURE = 85.0 # psi
TARGET_VACUUM = -14.7  # inHg

# ============================================
# CONNECT TO BROKER
# ============================================
client = mqtt.Client()

def on_connect(client, userdata, flags, rc):
    if rc == 0:
        print('Connected to MQTT broker')
    else:
        print(f'Failed to connect, return code {rc}')

client.on_connect = on_connect

try:
    client.connect(BROKER_HOST, BROKER_PORT)
    client.loop_start()
except ConnectionRefusedError:
    print('ERROR: Cannot connect to MQTT broker.')
    print('Make sure Mosquitto is running:')
    print('  mosquitto -v')
    exit(1)

# ============================================
# TC CHARACTERISTICS
# Each TC has slightly different behavior
# ============================================
tc_configs = []
for i in range(NUM_TCS):
    tc_configs.append({
        'offset': random.uniform(-3.0, 3.0),   # some TCs run hotter/colder
        'lag': random.uniform(0, 8.0),          # some TCs respond slower
        'noise': random.uniform(0.5, 2.0),      # sensor noise amplitude
    })

# ============================================
# SIMULATION LOOP
# ============================================
cycle_time = 0
TOTAL_CYCLE = RAMP_DURATION + HOLD_DURATION + COOL_DURATION + IDLE_DURATION

print(f'Simulating {NUM_TCS} thermocouples on autoclave/{AUTOCLAVE_ID}/')
print(f'Cycle: {RAMP_DURATION}s ramp, {HOLD_DURATION}s hold, {COOL_DURATION}s cool, {IDLE_DURATION}s idle')
print(f'Publishing every 1 second...')
print('─' * 60)

try:
    while True:
        # Determine current phase
        if cycle_time < RAMP_DURATION:
            phase = 'ramp_up'
            phase_progress = cycle_time / RAMP_DURATION
        elif cycle_time < RAMP_DURATION + HOLD_DURATION:
            phase = 'hold'
            phase_progress = 1.0
        elif cycle_time < RAMP_DURATION + HOLD_DURATION + COOL_DURATION:
            phase = 'cool_down'
            phase_progress = (cycle_time - RAMP_DURATION - HOLD_DURATION) / COOL_DURATION
        else:
            phase = 'idle'
            phase_progress = 0.0

        # Publish each TC temperature
        for tc_num in range(1, NUM_TCS + 1):
            cfg = tc_configs[tc_num - 1]
            noise = random.uniform(-cfg['noise'], cfg['noise'])

            if phase == 'ramp_up':
                # Ramp with lag per TC
                effective_progress = max(0, (cycle_time - cfg['lag']) / RAMP_DURATION)
                effective_progress = min(1.0, effective_progress)
                temp = ROOM_TEMP + (TARGET_TEMP - ROOM_TEMP) * effective_progress
                temp += cfg['offset'] * effective_progress  # offset grows as temp rises

            elif phase == 'hold':
                temp = TARGET_TEMP + cfg['offset']

            elif phase == 'cool_down':
                temp = TARGET_TEMP + cfg['offset'] * (1 - phase_progress)
                temp -= (TARGET_TEMP - ROOM_TEMP) * phase_progress

            else:  # idle
                temp = ROOM_TEMP

            temp += noise
            temp = round(max(ROOM_TEMP - 5, temp), 1)

            client.publish(
                f'autoclave/{AUTOCLAVE_ID}/tc/{tc_num}/temperature',
                str(temp),
                qos=0
            )

        # Publish process values
        if phase in ('ramp_up', 'hold'):
            pressure = TARGET_PRESSURE + random.uniform(-0.5, 0.5)
            vacuum = TARGET_VACUUM + random.uniform(-0.3, 0.3)
        elif phase == 'cool_down':
            pressure = TARGET_PRESSURE * (1 - phase_progress) + random.uniform(-0.3, 0.3)
            vacuum = TARGET_VACUUM * (1 - phase_progress) + random.uniform(-0.2, 0.2)
        else:
            pressure = 0.0
            vacuum = 0.0

        client.publish(f'autoclave/{AUTOCLAVE_ID}/pressure', str(round(pressure, 1)))
        client.publish(f'autoclave/{AUTOCLAVE_ID}/vacuum', str(round(vacuum, 1)))
        client.publish(f'autoclave/{AUTOCLAVE_ID}/status', phase)

        # Console output
        tc1_temp = round(ROOM_TEMP + (TARGET_TEMP - ROOM_TEMP) * phase_progress, 1) if phase != 'idle' else ROOM_TEMP
        mins = cycle_time // 60
        secs = cycle_time % 60
        print(f'  [{mins:02d}:{secs:02d}]  phase={phase:<10s}  TC1~{tc1_temp}F  pressure={pressure:.1f}psi', end='\r')

        # Advance time
        cycle_time += 1
        if cycle_time >= TOTAL_CYCLE:
            cycle_time = 0
            print(f'\n  ── Cycle complete, restarting ──')

        time.sleep(1)

except KeyboardInterrupt:
    print('\n\nShutting down simulator...')
    client.loop_stop()
    client.disconnect()
    print('Done.')
