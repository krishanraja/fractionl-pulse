Status: `trial_wikipedia` asks each page up to three times on a 429, a 5xx or a dropped connection before it gives up; any other answer is still taken as given.
Changed: 2026-12-21 One busy answer failed the whole Wikipedia reading, so the last one was carried and the AI observatory's weekly report held on `pulse_not_collected`. The stored error was not read, so a passing failure is the likely cause, not a proven one.
Next: Read `trial_wikipedia` in the next daily `collect-trials` runs; if it still fails, the stored report names the answer it got.
North Star check (2026-12-21): holds.
