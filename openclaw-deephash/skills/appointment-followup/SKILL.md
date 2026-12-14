---
name: DeepHash Appointment follow-up
slug: openclaw-appointment-followup
description: Save appointment dates, times, and confirmation numbers into DeepHash memory and alert on iPhone.
trigger: call_recap
allowed_tools: [read_memory, save_memory]
---

## Goal
Keep confirmed appointments synced between desktop OpenClaw and DeepHash iPhone memory.

## Steps
1. Extract date, time, location, and confirmation number from call notes or confirmations.
2. Check `deephash_memory_read` to avoid duplicate entries, then save with `deephash_memory_save`.
3. Send a short confirmation summary via `deephash_push_alert` (automatically respects iPhone quiet hours).
