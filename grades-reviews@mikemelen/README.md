# Grades.com Reviews

See how your businesses are doing on [Grades.com](https://www.grades.com) right on your desktop: your star rating, review count, how many reviews need a reply, and the latest reviews from Google, Facebook and the other review sites Grades.com collects.

## What it shows

- Your business name, average star rating and total review count
- How many reviews need a reply
- The latest reviews (0 to 10): stars, reviewer, review site, how long ago, and the text
- Click a review to open it on its review site, or **Open Grades.com** to open your dashboard

The desklet is read-only. It never posts, replies or contacts anyone.

## Setup

1. Create a Grades.com API key in my.grades.com > Reviews MCP (https://my.grades.com/connect) with the `companies:read` and `reviews:read` scopes.
2. Add the desklet, open its settings and paste the key into **API key**.

## Settings

- **API key**: your Grades.com API key.
- **Business**: leave empty to combine all your businesses (up to 10), or enter a business name or ID to show just one.
- **Latest reviews to show**: 0 to 10 (default 3).
- **Width**: 200 to 800 pixels.
- **Refresh every**: 5 to 240 minutes (default 15).

## Privacy

The desklet talks only to the Grades.com Reviews API at `app.grades.com` over HTTPS, with GET requests. Your key is stored in this desklet's Cinnamon settings file in your home folder, sent only in the Authorization header to Grades.com, and never logged. Review text comes from your customers and is shown as plain text.
