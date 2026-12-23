# WhatsApp and email inside the CRM

Both channels show in the **Messages** tab of a person: what they wrote, what CTA replied, and the files. Click a conversation to read and reply. The **+** at the top right of that tab starts a new one and asks which mailbox or WhatsApp number to use.

Type passwords, tokens and secrets only into the CRM screens below. Never put them in a chat, an email or this repository.

## Email: sales@centraltradeagency.com

This is Twenty's own email feature, so there is nothing to build.

1. In Zoho Mail, signed in as sales@: **Settings → Mail Accounts → the address → IMAP Access**, tick it and save. Leave that page open: its server details show which servers the account uses.
2. In Zoho Accounts: **Security → App Passwords**, create one named "CTA CRM". The mailbox has two-step sign-in, so its normal password will not work here.
3. In the CRM: **Settings → Apps preferences → IMAP**. Add to the **Blocklist** first every address and domain whose mail must stay out. **Anything about SA Rawther Spices P Ltd must never enter this CRM**, and email sync filters by address only, not by content.
4. On the same page choose **Connect via IMAP/SMTP**, with the address as the user name and the app password for both parts:

| | Server on a paid Zoho plan | Port | Security |
|---|---|---|---|
| IMAP (receive) | `imappro.zoho.com` | 993 | SSL/TLS |
| SMTP (send) | `smtppro.zoho.com` | 465 | SSL/TLS |

A free plan uses `imap.zoho.com` and `smtp.zoho.com`. Follow what Zoho shows if it differs.

Once connected, a reply from the CRM goes to the customer at once. It does not pass through the CTA engine, so the engine's test-only switch and daily limit do not apply. Keep bulk mail out of this mailbox.

## WhatsApp: CTA's number on Meta

This needs the **WhatsApp Cloud API**: a Meta app with CTA's number added under WhatsApp. The WhatsApp Business app on a phone is not enough. Do not add a number to the Cloud API directly while that phone app is in use, because the number then leaves the app. Keeping both needs a Meta partner's sign-up ("coexistence").

1. In the CRM: **Settings → Apps → CTA CRM → Variables**, fill in and save:

| Setting | Where it comes from |
|---|---|
| WhatsApp phone number ID | Meta app → WhatsApp → API Setup |
| WhatsApp app secret | Meta app → App settings → Basic |
| WhatsApp webhook verify token | Any long phrase you make up |
| WhatsApp test numbers | CTA phones to try it with, e.g. `+919800000000` |

2. **Settings → Apps preferences → CTA CRM**, connect **WhatsApp Business (Meta)** and paste a permanent access token. Create it in Meta Business Settings under **System users**, with `whatsapp_business_messaging` and `whatsapp_business_management`. The person who connects is the one who can reply; colleagues can read.
3. The CRM adds a task, **Finish the WhatsApp setup in Meta**, with the address to enter in the Meta app under WhatsApp → Configuration. Subscribe to `messages`, and to `smb_message_echoes` if the number is also used in the phone app.
4. Meta can only call a public `https` address. Publish only the path `/webhooks/server/` of the CRM. Never publish the trial CRM itself, which has a shared demo login.
5. Try it with a test number. When satisfied, set **Send WhatsApp messages to anyone** to `true`.

### Rules WhatsApp sets

- **24 hours.** Free text and files can be sent only within 24 hours of the customer's last message. To write first, or later than that, put an approved template with exactly one variable, `{{1}}`, in **WhatsApp opening template**. The text typed in the CRM fills that variable, so the customer sees the template's words around it.
- **STOP.** After a customer writes STOP, the CRM will not send them a template until they write START or subscribe again. Replies within 24 hours remain possible.
- **Cost.** Meta charges for template messages and, since 1 October 2026, for replies too. Check the current India rate in Meta's price list.

### What the CRM does by itself

- Finds the person by phone number, or creates one with their WhatsApp name.
- Saves received files up to 25 MB. If one cannot be copied, it adds a task to open it on the phone.
- Adds a task when WhatsApp reports that a message was not delivered, with the reason.
- Keeps out any message that names SA Rawther Spices P Ltd and adds a task for Anish with the sender's number, without the text.
- Refuses any incoming call that is not signed with Meta's app secret.

## For developers

The code is in `packages/twenty-apps/internal/cta-crm/src/whatsapp/`, with its entry points in `src/logic-functions/whatsapp-*.ts`. It is separate from the engine's `meta-whatsapp` and `whatsapp-cloud-send` adapters, which run sequences and stay off. Connect the number to one of them only, because Meta calls one address per app. `src/__tests__/whatsapp.integration-test.ts` runs the whole path on a live Twenty (2.66 or later) against a local stand-in for Meta.
