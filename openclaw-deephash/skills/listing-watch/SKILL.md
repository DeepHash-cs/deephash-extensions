---
name: DeepHash Listing watch
slug: openclaw-listing-watch
description: Watch local businesses and services against criteria and push an iPhone alert only on new matches.
trigger: heartbeat
allowed_tools: [search_directory, read_memory, save_memory]
---

## Goal
Monitor local services or listings against user criteria without noisy repeats.

## Steps
1. Read criteria and previously seen results from `deephash_memory_read`.
2. Search with `deephash_lookup_business` for matching listings in the target area.
3. For new matches only, save with `deephash_memory_save` and notify via `deephash_push_alert`; otherwise return `NO_REPLY`.
