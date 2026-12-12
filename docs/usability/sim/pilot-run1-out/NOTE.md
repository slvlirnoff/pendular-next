# Pilot run 1 (12 Dec 2026, 22:16–22:33 UTC): stopped by a harness bug

110 turns (the cap), $13.79, and the demo clock only reached Thursday 10 Dec 14:00.

Cause: `routeContact` in director.mjs matched any single name token anywhere in an actor's CONTACT.
Claire's call to the demo employee Inès Morel went to cast member Daniel Morel. Her multi-recipient
CONTACT lines went whole to everyone named in them. Each recipient answered "why do I get this?",
naming the others, and the messages bounced every 15 demo minutes. From Thursday 08:45, almost every
turn was claire/daniel/nadia/ines replying to one another about a "routing problem".
The tool did not cause it: the actors used it normally on Wednesday.

Fixed for run 2: each CONTACT part goes only to the person named before its ":" (full name, alias,
or a first name not followed by another surname), and each sender→recipient pair is capped at 2 messages a day.
