---
agent:
  instructions: Use this search API to find relevant content across this site with keywords or natural-language queries, instead of crawling individual pages. Results are returned in Markdown.
  endpoint: https://docs.coingecko.com/.well-known/search?q={query}
  method: GET
  documentation: https://developers.cloudflare.com/ai-search/how-to/search-for-agents/
---

> ## Documentation Index
> Fetch the complete documentation index at: https://docs.coingecko.com/llms.txt
> Use this file to discover all available pages before exploring further.

# Data Delivery Methods

> REST API, WebSocket, and Webhooks — choose the right method for your use case

Three ways to access Coingecko data. Pick the one that fits your application — or combine them.

![Diagram showing three data delivery methods: REST API uses HTTP request-response, WebSocket maintains a persistent connection, and Webhook sends event-driven HTTP callbacks](https://mintcdn.com/coingecko/i9l2MT4etZGYjSx8/assets/images/data-delivery-methods.gif?s=bbe69f44a42f8d5b4b98993231f3c7cb)

| | REST API | WebSocket | Webhooks <sup>NEW</sup> |
| - | - | - | - |
| **Communication** | Request → Response | Persistent connection | Event-driven callback |
| **Data flow** | You pull | Pushed to you | Pushed to you |
| **Latency** | Per-request | Real-time | Near real-time |
| **Use case** | On-demand queries, polling | Live streaming, trading | Reacting to data changes |

> [card] [Share Feedback](https://tally.so/r/2EgG4p)
>
> Tell us how you use Coingecko's data delivery methods and what you'd like to see next.

***

## REST API — You ask, we answer

Send an HTTP request, get a JSON response. The simplest way to query prices, market data, historical charts, and more.

```bash Pro API theme={null}
curl "https://pro-api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd" \
  -H "x-cg-pro-api-key: YOUR_API_KEY"
```

```bash Demo API theme={null}
curl "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd" \
  -H "x-cg-demo-api-key: YOUR_API_KEY"
```

> [card] Best for
>
> * On-demand data fetches (prices, coin info, historical charts)
> * Periodic polling on a schedule
> * Backfilling or one-time data pulls
> * Prototyping and quick integrations

> [card] Coverage
>
> * 65+ endpoints on Demo plan, 70+ on Basic plan
> * 100+ endpoints on Analyst plan & above
> * Prices, market data, exchanges, NFTs, onchain DEX data, and more

> [!NOTE]
>
> Available on **all plans**, including the free Demo plan.

> [card] [Explore REST API Endpoints](https://docs.coingecko.com/reference/endpoint-overview.md)
>
> Browse all available endpoints across Coingecko and Onchain APIs.

***

## WebSocket — Stream data in real time

A persistent connection that pushes updates to your application as they happen. Subscribe once, receive continuous data — no repeated requests.

> [card] Best for
>
> * Live price tickers and trading dashboards
> * Real-time DEX trade monitoring
> * Streaming OHLCV candlestick charts
> * Any application where latency matters

> [card] Channels
>
> * `C1` — Coingecko coin prices
> * `G1` — Onchain token prices
> * `G2` — Onchain trades
> * `G3` — Onchain OHLCV candles
> * `G4` — Onchain new tokens
> * `G5` — Onchain pool stats

> [!NOTE]
>
> Requires [Basic plan & above](https://www.coingecko.com/en/api/pricing).

> [card] [Explore WebSocket Channels](https://docs.coingecko.com/websocket.md)
>
> Stream real-time prices, trades, and OHLCV data.

***

## Webhooks — Get notified when data changes

Event-driven callbacks that push notifications to your server when specific changes happen on Coingecko — no polling required.

> [card] Best for
>
> * Keeping your database in sync with Coingecko
> * Reacting to coin metadata changes (rebrands, new chains, alerts)
> * Compliance and risk monitoring
> * Replacing cron jobs with event-driven updates

> [card] Events
>
> * `cg.coin.info.updated` — coin metadata changes across all active coins
> * `cg.coin.price.moved` — significant price moves of top-100 coins
> * `cg.coin.listed` — new token listings
> * `cg.coin.exchange.added` — coins newly tracked on an exchange
> * [View all events →](https://docs.coingecko.com/webhooks.md#event-types)

> [!NOTE]
>
> Requires [Basic plan & above](https://www.coingecko.com/en/api/pricing).

> [card] [Explore Webhook Events](https://docs.coingecko.com/webhooks.md)
>
> Set up event-driven notifications for coin data changes.

***

## Plan Access

| | REST API | WebSocket | Webhooks <sup>NEW</sup> |
| - | :-: | :-: | :-: |
| **Demo** (Free) | 65+ endpoints | — | — |
| **Basic** | 70+ endpoints | ✅ 5 sockets | ✅ 1 endpoint |
| **Analyst & above** | 100+ endpoints | ✅ 10 sockets | ✅ 5 endpoints |
| **Enterprise** | 105+ endpoints | ✅ Custom | ✅ Custom |
| **Credit cost** | 1 per call | 0.1 per response | 10 per event |

> [!TIP]
>
> Not sure which plan to choose? Check out the [pricing page](https://www.coingecko.com/en/api/pricing) for a full breakdown.

## Which Method Should You Use?

> [accordion] I want to build a portfolio tracker
>
> Use **REST API** to fetch prices and historical data on a schedule. Add **WebSocket** if you need live price updates on a dashboard.

> [accordion] I'm building a trading bot
>
> Use **WebSocket** for real-time price feeds and trade data. Supplement with **REST API** for reference data like coin metadata or historical OHLC.

> [accordion] I need to keep my database in sync with Coingecko
>
> Use **Webhooks** to receive notifications when data changes — no constant polling. Use **REST API** to backfill or fetch full records on demand.

> [accordion] I'm just getting started
>
> Start with **REST API** — available on all plans including the free Demo. Add WebSocket or Webhooks later as your needs grow.

***

> [card] [Share Feedback](https://tally.so/r/2EgG4p)
>
> Tell us how you use Coingecko's data delivery methods and what you'd like to see next.

[![Pay for your Coingecko API subscription with crypto](https://mintcdn.com/coingecko/yjZhP2nyEyOfbu6r/assets/images/crypto-payment-banner.png?fit=max\&auto=format\&n=yjZhP2nyEyOfbu6r\&q=85\&s=514a832a4b5a98d03da8a0aad722bceb)](https://docs.coingecko.com/docs/crypto-payment.md)


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.