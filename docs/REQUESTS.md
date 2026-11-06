# Requests only you can make

Each of these needs your account, your email, or your signature.

## 1. Neon project

See `docs/DEPLOYMENT.md`, "What needs you".

## 2. The Odds API key

1. Go to https://the-odds-api.com and choose **Starter** (free, 500 credits a month).
2. Enter your email. No card is needed. Do not choose a paid plan.
3. Save the key that arrives by email:

   ```sh
   gh secret set ODDS_API_KEY --repo sariserhan/sports-intel
   ```

The next daily run collects prices. Nothing else changes.

## 3. Permission from Football-Data.co.uk

Its files have the history that would allow a real market benchmark, but no stated licence. This draft needs your review. Find the current contact on the site's Contact page.

> Subject: Permission to use Football-Data.co.uk data for private research
>
> Hello,
>
> I run a private research project that evaluates football prediction models. Your historical results and odds files would let me measure them against closing market prices.
>
> Your site does not state terms for the data, so I would like to ask before using it. Would you allow me to:
>
> 1. download the CSV files automatically, at a low rate, for private research;
> 2. store them, and use them to train and evaluate statistical models;
> 3. keep what I have stored if this permission later ends?
>
> I would not republish or resell the data, and I would credit Football-Data.co.uk in any published work. If I later wanted commercial use, I would ask you separately.
>
> If you are happy with this, a short written reply would be enough. If there are conditions or a fee, please let me know.
>
> Thank you,
> Serhan Sari

## 4. OddsPapi, if a second feed is wanted

Its terms bar resale, and say nothing about machine learning. Ask them in writing whether storing prices and training models on them is allowed.

## 5. Legal view on commercial use

Needed before any commercial use. It should cover Football DataCo's claim on Official Data, share-alike under CC BY-SA and ODbL, and betting-related rules where you operate.
