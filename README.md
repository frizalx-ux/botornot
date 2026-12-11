# BotOrNot — Manusia atau AI?
Chat anonim 2 menit, tebak lawanmu manusia asli atau AI. Tanpa daftar.
## Run lokal
`node server.js` → http://localhost:3000 (PORT env untuk ganti port)
## Env
- `AMD_API_KEY` — AMD Token Lab key (tanpa ini AI pakai canned replies, game tetap jalan)
- `AMD_MODEL` — default DeepSeek-V4-Flash
- `GAME_SECONDS` (120), `QUEUE_MS` (5000)
## Test
`node test.js`
Zero dependencies. Node >=18.
