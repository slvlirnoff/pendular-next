# Building address directory (geocoder step one)

`scripts/register-update.sh` downloads swisstopo's official directory of building addresses
(free geodata, "© swisstopo") into `building-addresses.csv` here (not in git), kept to the cantons
in `REGISTER_CANTONS` (default `VD,FR`). The parking API reads it at start and again within the hour
when it changes (`PARKING_REGISTER_FILE` to use another file). Run the script daily (cron) where the
network reaches data.geo.admin.ch.

A house the directory has is an exact match at its entrance point; otherwise the other geocoder
answers and the directory adds a doubt: house number not in the street, street in another postcode,
street not in the town. Every address is also checked for a PO box, an address abroad, and a home
placed on a company site.
