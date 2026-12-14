---
name: DeepHash Call prep brief
slug: openclaw-call-prep-brief
description: Pull DeepHash business directory info, past call notes, and bilingual talking points before calling.
trigger: manual
allowed_tools: [search_directory, read_memory]
---

## Goal
Prepare a 3-line brief before placing a call to a local business or returning a missed call.

## Steps
1. Look up the business with `deephash_lookup_business` and check past notes with `deephash_memory_read`.
2. Summarize hours, phone number, past topic, and open questions in 3 concise lines.
3. When calling across languages, include 3-5 short bilingual talking points.
4. Give the phone number, so the user can call. You can't call for them.
