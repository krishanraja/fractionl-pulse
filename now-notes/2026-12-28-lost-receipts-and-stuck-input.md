# Lost paid receipts settle themselves, and two method decisions are written up

Status: The code is written and tested with a made-up supplier. It is not deployed and has not met the real DataForSEO. When the answer to a paid request is lost, the functions now ask DataForSEO, for free, whether it received the request. If it did, the result is used and nothing is bought. If it provably did not, the missing part is bought once. If the answer is unclear, nothing is bought and an alert is raised the same day. A day on which some searches of an input failed is now marked `partial_day` in its collection receipt. No reading, weight, score or past record changed. No migration is needed.

Next: Krish decides the five points at the end of section 7 of docs/DATA_QUALITY_STRATEGY.md. The first is whether to run a free replay of two new scales for the LinkedIn input, which has read 100 every day because its scale ends at 10,000 profiles. The same section lists second suppliers, with prices, for the three inputs that all rely on DataForSEO.

North Star check (2026-12-28): holds. The streak cannot start until the LinkedIn input moves again, and to reach 30 days by 15 February 2027 it has to start by 17 January.
