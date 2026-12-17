# The status page

A public page that says whether Pareto, Paths and Prism are running, with the history of each
check, and that announces failures. It is [Gatus](https://gatus.io) (open source) behind Caddy,
on **a machine of its own**: on the installation's machine it would go down with what it watches.
The smallest VM will do (Gatus uses about 10 MB of memory, its history a few MB of disk).

Everything it does is in `config/config.yaml`; a change there is read again while it runs.

## Setting it up

On the status machine (Debian or Ubuntu with Docker, ports 80 and 443 open, the DNS record of
the status name pointing at it):

```sh
git clone <this repository> pareto && cd pareto/deploy/status
cp .env.example .env
# .env: STATUS_ADDRESS, the four addresses watched, STATUS_PUSH_TOKEN=$(openssl rand -hex 24),
#   and the bot and chat of the alerts (TELEGRAM_TOKEN, TELEGRAM_CHAT_ID: "Alerts" below)
docker compose up -d
```

The page is `https://<STATUS_ADDRESS>/`. To update: `git pull && docker compose up -d` (a change
of `config.yaml` alone needs no restart).

On the installation, so that the weekly data update reports in, add to its `deploy/.env`:

```sh
STATUS_PUSH_URL=https://<STATUS_ADDRESS>/api/v1/endpoints/3--data_weekly-data-update/external
STATUS_PUSH_TOKEN=<the same value as on the status machine>
```

## What is checked

| Group | Line | Passes when | Every |
|---|---|---|---|
| Sites | Pareto, Paths, Prism | the page answers within 3 s and its certificate has more than 10 days left | 1 min |
| Services | API | `/api/health` answers | 1 min |
| | Routing (MOTIS), Car routing (Valhalla), Real-time gateway | `/api/health/services` says each one is up | 1 min |
| | Trip search | a trip from Lausanne to Bern, leaving now, is found within 15 s | 5 min |
| | Place search | "Lausanne" finds places | 5 min |
| Data | Data release | every file of the release and every dataset is there | 10 min |
| | Timetable ahead | MOTIS can plan more than 21 days ahead | 1 h |
| | Weekly data update | `update-data.sh` said it went well, and said something in the last 8 days | told, not asked |
| Real time | Feeds fetched | every feed with a key was fetched in the last 5 minutes | 2 min |
| | Feeds taken by MOTIS | MOTIS asked the gateway for the trip updates in the last 5 minutes | 2 min |
| | Shared mobility | the providers of the national feed are loaded in MOTIS, or the feed is not used | 10 min |
| opentransportdata.swiss | Train formation, Prices (OJP Fare) | the last calls made for travellers did not all fail | 5 min |
| | Occupancy forecast | the forecast downloaded covers today | 5 min |
| Pendular (in Sites and Services) | Pendular, Pendular demo | the employee app answers within 3 s, certificate as above | 1 min |
| | Pendular API, Pendular demo API | `/api/health` answers in the right mode (production, demo) | 1-2 min |
| | Pendular database | `/api/health/services` says the company's Postgres answers | 1 min |
| | Pendular live data | the Pareto API that Pendular asks for commutes and trips answers (or is not used) | 5 min |
| Plaza demo (in Sites and Services) | Plaza demo shop, admin, Paths | the shop (`/`), the admin (`/admin/`) and its Paths (`/paths/fr/`) answer within 3 s | 1 min |
| | Plaza demo Pocket, mybuxi portal | Pocket (`POCKET_DEMO_URL`, `/`) and mybuxi's Perron portal (`/portal`) answer within 3 s, certificate as above | 1 min |
| | Plaza shop API, admin API, mock partners | `/api/health`, `/admin/api/health`, the hub's `/partners/hub/panel.js` | 1 min |
| | Plaza SBB Perron, mybuxi Perron | each Perron's `/x-perron/health` says ok | 1 min |
| | Plaza routing (MOTIS), on-demand zones | its own MOTIS answers (`/paths/health/services`); Paths knows on-demand zones (`/api/paths/zones`) | 1 / 10 min |
| | Plaza data release (in Data) | its release is complete and plans more than 21 days ahead (`/paths/health/data`) | 1 h |
| Others | Usage statistics | Umami answers | 5 min |

The health addresses behind most lines are described in `deploy/README.md`, "Health". The two
opentransportdata.swiss lines make no call there: they show how real requests went, so a service
nobody used since the gateway started passes as `idle`.

An installation without Prism, without the statistics or without a host of its own for Paths:
take the lines it does not have out of `config.yaml` (or give Paths `PARETO_URL/paths` as its
address: `PATHS_URL` is also where the trip and place searches are asked).

## Alerts

A line that fails three times in a row is announced, and again when it is over; the timetable
running out and a failed data update at once; a late feed after five checks. Alerts are written
to a Telegram chat by a bot:

1. Create a bot with [@BotFather](https://t.me/BotFather) (`/newbot`): it gives the token,
   `TELEGRAM_TOKEN`. It is a secret: whoever has it writes as the bot.
2. Write to the bot (press Start), or add it to a group and name it in a message there.
3. The chat's number, `TELEGRAM_CHAT_ID`, is then in
   `https://api.telegram.org/bot<token>/getUpdates`, under `chat.id` (negative for a group).

The sites and the services (what a visitor notices) are announced by e-mail too, once the mail
server, a sending address with its password and the receivers are in `.env` (`SMTP_HOST`,
`SMTP_FROM`, `SMTP_PASSWORD`, `ALERT_EMAIL_TO`); without them only Telegram is written to. To
send more lines by e-mail, add `- type: email` to their `alerts:` in `config.yaml`.

For Slack or another channel, Gatus's own documentation lists what goes under
`alerting:` in `config.yaml`; each line's `alerts:` then names that type.

## Good to know

- The page is public and shows the addresses asked and the conditions. It shows nothing the
  health addresses do not already say to anyone.
- The line of the data update takes results from whoever has `STATUS_PUSH_TOKEN`; nothing else
  can be written from outside.
- The history is in the `status_gatus_data` volume: the page starts empty without it, nothing
  else is lost.
- The status machine in another zone than the installation still shares its provider: when both
  are unreachable, nothing announces it.
