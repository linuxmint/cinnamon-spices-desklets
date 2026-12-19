# Cheap Flights

Shows the cheapest round trip of a chosen number of nights from your home city to each
destination you list, with the dates and the total price for all travellers.

Prices come from the [Travelpayouts](https://www.travelpayouts.com/) (Aviasales) data API.
These are cached fares found by other travellers' searches in the last few days, so they
are a guide to when it is cheap to fly, not a live booking quote.

## Setup

1. Create a free Travelpayouts account and copy your API token from the API section
   of your account.
2. Save the token in a file that only you can read:

   ```
   mkdir -p ~/.config/travelpayouts
   nano ~/.config/travelpayouts/token
   chmod 600 ~/.config/travelpayouts/token
   ```

   The token is read by the desklet's fetcher and sent only in a request header to
   Travelpayouts. It is never stored in the desklet's settings.
3. Right-click the desklet → **Configure…** and set your home city, the destinations
   (city name and number of nights), travellers and currency.

## Notes

- Uses `python3`, which is installed by default on Linux Mint.
- Prices are refreshed every few hours (configurable). Results are cached in
  `~/.cache/flight-desklet/`.
- Prices with children are an estimate: cached fares are adult fares.
- The desklet never shows notifications.
