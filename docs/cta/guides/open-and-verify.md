# Open the CRM on your laptop and check it works

This starts a private copy of the CRM on your own computer with made-up demo data, so you can click around and try everything. Nothing is emailed, messaged or sent to AI, and none of your real data is used.

## Once: install Docker Desktop
1. Download Docker Desktop for Windows from docker.com and install it (it asks for administrator approval).
2. Restart Windows when it asks, then open Docker Desktop once and wait until it says it is running.

## Every time: start the CRM
1. Open PowerShell.
2. Run:
   ```powershell
   C:\Users\anish\dev\cta-crm\packages\twenty-cta\scripts\start-local.ps1
   ```
   The first run downloads the software and takes 5–10 minutes. Later runs take about a minute.
3. Your browser opens **http://localhost:2021**. Click **Continue with Email**; the demo login is already filled in.

## Check every function
1. Press **Ctrl+K** and choose **CRM health and demo**.
2. Each row is one part of the CRM, with a coloured light:
   - green = working, orange = needs attention, red = not working, grey = switched off on purpose (for example email sending).
3. **Run check** tests that part safely: it only reads the demo data or tests a sample, and never changes anything.
4. **Try it** asks the CRM a sample question and shows the answer under the row.
5. **Open screen** takes you to that part of the CRM.

## Talk to the CRM
Press **Ctrl+K → Talk to CRM** and try:
- "Any new enquiries today?"
- "Who should I chase today?"
- "Sami Labs (demo) wants 200 kg Bacopa extract 20% CIF Hamburg", then answer "yes"
- "undo"

AI is off in the demo, so the CRM understands common phrasings and shows a menu for the rest. To try the AI, add an Anthropic key to `packages\twenty-cta\deploy\.env.demo` (`CTA_AI_ENABLED=true`, a key, model prices and a small monthly budget) and run the start script again.

## Stop it
```powershell
docker compose -f C:\Users\anish\dev\cta-crm\packages\twenty-cta\deploy\docker-compose.demo.yml down
```
Add `-v` at the end to delete the demo data too.

Screenshots will be added here after the first run on this laptop.
