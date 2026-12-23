# Open the CRM on your laptop and check it works

This starts a private copy of the CRM on your own computer with made-up demo data, so you can click around and try everything. Nothing is emailed, messaged or sent to AI, and none of your real data is used.

## Start the CRM
Double-click **Open CRM** in the `CRM` project folder. It runs `packages\twenty-cta\scripts\start-local.ps1`.

- **First time:** it offers to install Docker Desktop, the free program the CRM runs in. Type Y, approve the Windows prompts, restart Windows, then double-click **Open CRM** again. Accept Docker's terms if it shows them. That run downloads the CRM and takes 5–10 minutes.
- **After that:** it starts Docker if needed, starts the CRM and opens **http://localhost:2021**. Click **Continue**, then **Sign in**; the demo login is already filled in. Your trade screens (Enquiries, Quotations, Products and the rest) are in the left menu; **+ Create** at the top adds a record.

Records you add, change or delete are kept between starts. They live only on this laptop and are not backed up, so keep a copy of anything important elsewhere.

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
Quit Docker Desktop (right-click its icon near the clock). Your data is kept.

To delete all the data and start fresh:
```powershell
docker compose --env-file C:\Users\anish\dev\cta-crm\packages\twenty-cta\deploy\.env.demo -f C:\Users\anish\dev\cta-crm\packages\twenty-cta\deploy\docker-compose.demo.yml down -v
```

Screenshots will be added here after the first run on this laptop.
