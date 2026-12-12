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

# WebSocket

> Stream real-time crypto data with Coingecko WebSockets

## Stream Real-Time Crypto Data with Coingecko WebSockets

Coingecko WebSocket API provides a persistent connection for real-time data streaming — receive market updates the moment they happen, without polling.

> [!TIP]
>
> Coingecko WebSocket is available for [paid plan](https://www.coingecko.com/en/api/pricing) customers (Basic plan & above).
>
> * Basic, Analyst, Lite, Pro, and Pro+ self-serve plans include:
>   * Max connections: 5 concurrent socket connections on **Basic plan**, 10 on **Analyst plan & above**
>   * Max subscriptions: 100 token or pool data subscriptions per channel, per socket
>   * Channel access: all 6 channels ([OnchainNewToken](https://docs.coingecko.com/websocket/onchainnewtoken.md) requires **Analyst plan & above**)
>   * Credit charge: 0.1 credit per response returned, deducting from monthly API plan credits
> * **Enterprise plan** clients who want higher limits (max connections, max subscriptions, lower credit charge) — contact your Customer Success Manager.

> [!NOTE]
>
> Coingecko WebSocket is a supplementary delivery mechanism for live data streaming. Currently in beta — excluded from the SLA applicable to the Coingecko API Platform.

> [card] [Share Feedback](https://tally.so/r/2EgG4p)
>
> Help us improve WebSocket — share your suggestions and feedback.

### Channel & Data Support

| WebSocket Channel | Channel Code | Details |
| - | - | - |
| [CGSimplePrice](https://docs.coingecko.com/websocket/cgsimpleprice.md) | C1 | Real-time coin prices, as seen on Coingecko.com |
| [OnchainSimpleTokenPrice](https://docs.coingecko.com/websocket/onchainsimpletokenprice.md) | G1 | Real-time token prices, as seen on GeckoTerminal.com |
| [OnchainTrade](https://docs.coingecko.com/websocket/onchaintrade.md) | G2 | Real-time pool transactions, as seen on GeckoTerminal.com |
| [OnchainOHLCV](https://docs.coingecko.com/websocket/onchainohlcv.md) | G3 | Real-time OHLCV data for pools, as seen on GeckoTerminal.com |
| [OnchainNewToken](https://docs.coingecko.com/websocket/onchainnewtoken.md) | G4 | Real-time new token addresses and launchpad graduations, as seen on GeckoTerminal.com |
| [OnchainPoolStats](https://docs.coingecko.com/websocket/onchainpoolstats.md) | G5 | Real-time rolling buy/sell stats for pools, as seen on GeckoTerminal.com |
| (More coming soon!) | | |

### Connection Handling

1. **Ping/Pong Mechanism:**
   * Server sends a ping every 10 seconds.
   * If no pong is received within 20 seconds, the connection is automatically closed.
   * Ensure your WebSocket client responds to pings with pongs — most libraries handle this automatically, but verify your implementation.

2. **Planned Disconnections (Deployments & Reboots):**
   * System reboots or deployments may temporarily disconnect active connections.
   * Your application should automatically reconnect on disconnection. Use exponential backoff to avoid overwhelming the server during widespread disconnections.

> [card] [Access WebSocket](https://www.coingecko.com/en/api/pricing)
>
> Subscribe to a Basic plan or above to start streaming real-time data.

[![Pay for your Coingecko API subscription with crypto](https://mintcdn.com/coingecko/yjZhP2nyEyOfbu6r/assets/images/crypto-payment-banner.png?fit=max\&auto=format\&n=yjZhP2nyEyOfbu6r\&q=85\&s=514a832a4b5a98d03da8a0aad722bceb)](https://docs.coingecko.com/docs/crypto-payment.md)


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.