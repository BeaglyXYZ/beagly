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

# Endpoint Overview

> Complete list of endpoints available in the Pro API

> [card] [Set up your API key yet?](https://docs.coingecko.com/reference/authentication.md)
>
> Authenticate your requests to start using the Pro API.

> [!NOTE]
>
> Plan-specific endpoint access is marked as:
>
> * Analyst+ — Only available to [Analyst, Lite, Pro, and Enterprise](https://www.coingecko.com/en/api/pricing) plan
> * Enterprise — Exclusively available to [Enterprise](https://www.coingecko.com/en/api/enterprise) plan
> * All other endpoints are available to all paid plans, including **Basic plan**
>
> Some endpoints have parameters or data access exclusive to certain plans — refer to the endpoint reference page for details.

Rows marked Analyst+ require the Analyst plan or above. Rows marked Enterprise require the Enterprise plan. Unmarked rows are available on all paid plans, including Basic.

Some plan limits apply to parameters rather than whole endpoints, such as Enterprise-only `interval` values. Each endpoint's reference page states its parameter-level plan limits.

## Coingecko

### Price

| Endpoint | Description |
| - | - |
| [/simple/price](https://docs.coingecko.com/reference/simple-price.md) | Query prices of one or more coins by Coin API IDs, symbols, or names |
| [/simple/token\_price/\{id}](https://docs.coingecko.com/reference/simple-token-price.md) | Query one or more token prices by token contract addresses |

### Search & ID Map

| Endpoint | Description |
| - | - |
| [/search](https://docs.coingecko.com/reference/search-data.md) | Search for coins, categories and markets on Coingecko |
| [/coins/list](https://docs.coingecko.com/reference/coins-list.md) | Query all supported coins with coin ID, name and symbol |
| [/asset\_platforms](https://docs.coingecko.com/reference/asset-platforms-list.md) | Query all supported asset platforms (blockchain networks) |
| [/token\_lists/\{asset\_platform\_id}/all.json](https://docs.coingecko.com/reference/token-lists.md) | Full list of tokens on a blockchain network supported by Ethereum token list standard |
| [/simple/supported\_vs\_currencies](https://docs.coingecko.com/reference/simple-supported-currencies.md) | Query all supported currencies on Coingecko |

### Coins

| Endpoint | Description |
| - | - |
| [/coins/markets](https://docs.coingecko.com/reference/coins-markets.md) | Query all supported coins with price, market cap, volume and market data |
| [/coins/\{id}](https://docs.coingecko.com/reference/coins-id.md) | Query all metadata and market data of a coin by coin ID |
| [/coins/\{id}/contract/\{contract\_address}](https://docs.coingecko.com/reference/coins-contract-address.md) | Query all metadata and market data of a coin by asset platform and token contract address |
| [/coins/\{id}/tickers](https://docs.coingecko.com/reference/coins-id-tickers.md) | Query coin tickers on both CEX and DEX by coin ID |
| [/coins/\{id}/history](https://docs.coingecko.com/reference/coins-id-history.md) | Query historical data (price, market cap, 24hr volume, etc.) at a given date by coin ID |
| [/coins/list/new](https://docs.coingecko.com/reference/coins-list-new.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Query the latest 200 coins recently listed on Coingecko |
| [/coins/top\_gainers\_losers](https://docs.coingecko.com/reference/coins-top-gainers-losers.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Query top 30 coins with largest price gain and loss by time duration |
| [/coins/\{id}/supply\_breakdown](https://docs.coingecko.com/reference/coins-id-supply-breakdown.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Query the supply breakdown of a coin based on provided coin ID |
| [/coins/megafilter](https://docs.coingecko.com/reference/coins-megafilter.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Query coins by market cap, volume, FDV, price and price change, filtered by category, exchange or asset platform |

### Coin Charts

| Endpoint | Description |
| - | - |
| [/coins/\{id}/market\_chart](https://docs.coingecko.com/reference/coins-id-market-chart.md) | Historical chart data (price, market cap, 24hr volume) by coin ID |
| [/coins/\{id}/market\_chart/range](https://docs.coingecko.com/reference/coins-id-market-chart-range.md) | Historical chart data within a time range by coin ID |
| [/coins/\{id}/contract /\{contract\_address}/market\_chart](https://docs.coingecko.com/reference/contract-address-market-chart.md) | Historical chart data by asset platform and token contract address |
| [/coins/\{id}/contract /\{contract\_address}/market\_chart/range](https://docs.coingecko.com/reference/contract-address-market-chart-range.md) | Historical chart data within a time range by asset platform and token contract address |
| [/coins/\{id}/ohlc](https://docs.coingecko.com/reference/coins-id-ohlc.md) | OHLC chart by coin ID |
| [/coins/\{id}/ohlc/range](https://docs.coingecko.com/reference/coins-id-ohlc-range.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | OHLC chart within a time range by coin ID |
| [/coins/\{id}/circulating\_supply\_chart](https://docs.coingecko.com/reference/coins-id-circulating-supply-chart.md) Enterprise (This endpoint is exclusively available to Enterprise plan.) | Historical circulating supply by coin ID |
| [/coins/\{id} /circulating\_supply\_chart/range](https://docs.coingecko.com/reference/coins-id-circulating-supply-chart-range.md) Enterprise (This endpoint is exclusively available to Enterprise plan.) | Historical circulating supply within a time range by coin ID |
| [/coins/\{id}/total\_supply\_chart](https://docs.coingecko.com/reference/coins-id-total-supply-chart.md) Enterprise (This endpoint is exclusively available to Enterprise plan.) | Historical total supply by coin ID |
| [/coins/\{id}/total\_supply\_chart/range](https://docs.coingecko.com/reference/coins-id-total-supply-chart-range.md) Enterprise (This endpoint is exclusively available to Enterprise plan.) | Historical total supply within a time range by coin ID |

### Categories

| Endpoint | Description |
| - | - |
| [/coins/categories/list](https://docs.coingecko.com/reference/coins-categories-list.md) | Query all supported coin categories on Coingecko |
| [/coins/categories](https://docs.coingecko.com/reference/coins-categories.md) | Query all coin categories with market data (market cap, volume, etc.) |

### RWA

| Endpoint | Description |
| - | - |
| [/rwas/list](https://docs.coingecko.com/reference/rwas-list.md) | Query all supported real world assets (RWAs) with RWA ID, name and symbol |
| [/rwas/markets](https://docs.coingecko.com/reference/rwas-markets.md) | Query all supported RWAs with price, market cap, volume and market data |
| [/rwas/\{id}](https://docs.coingecko.com/reference/rwas-id.md) | Query all metadata, market data and tokens of an RWA by RWA ID |
| [/rwas/\{id}/tickers](https://docs.coingecko.com/reference/rwas-id-tickers.md) | Query RWA token tickers on centralized and decentralized exchanges by RWA ID |
| [/rwas/\{id}/market\_chart](https://docs.coingecko.com/reference/rwas-id-market-chart.md) | Query historical chart data of an RWA including price, market cap and 24hrs volume |
| [/rwas/issuers/list](https://docs.coingecko.com/reference/rwas-issuers-list.md) | Query all supported RWA issuers with issuer ID and name |
| [/rwas/issuers/\{id}](https://docs.coingecko.com/reference/rwas-issuers-id.md) | Query market data and tokens of an RWA issuer by issuer ID |

### Exchanges

| Endpoint | Description |
| - | - |
| [/exchanges/list](https://docs.coingecko.com/reference/exchanges-list.md) | Query all supported exchanges with ID and name |
| [/exchanges](https://docs.coingecko.com/reference/exchanges.md) | Query all supported exchanges with data (ID, name, country, etc.) |
| [/exchanges/\{id}](https://docs.coingecko.com/reference/exchanges-id.md) | Query exchange data and top 100 tickers by exchange ID |
| [/exchanges/\{id}/tickers](https://docs.coingecko.com/reference/exchanges-id-tickers.md) | Query exchange tickers by exchange ID |
| [/exchanges/\{id}/volume\_chart](https://docs.coingecko.com/reference/exchanges-id-volume-chart.md) | Historical volume chart data in BTC by exchange ID |
| [/exchanges/\{id}/volume\_chart/range](https://docs.coingecko.com/reference/exchanges-id-volume-chart-range.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Historical volume chart data in BTC within a date range by exchange ID |

### Derivatives

| Endpoint | Description |
| - | - |
| [/derivatives/exchanges/list](https://docs.coingecko.com/reference/derivatives-exchanges-list.md) | Query all supported derivatives exchanges with ID and name |
| [/derivatives](https://docs.coingecko.com/reference/derivatives-tickers.md) | Query all tickers from derivatives exchanges |
| [/derivatives/underlyings/list](https://docs.coingecko.com/reference/derivatives-underlyings-list.md) | Query all supported derivatives underlying assets with ID, name, symbol and underlying type |
| [/derivatives/underlyings](https://docs.coingecko.com/reference/derivatives-underlyings.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Query all supported derivatives underlying assets with price, open interest, funding rate and volume |
| [/derivatives/exchanges](https://docs.coingecko.com/reference/derivatives-exchanges.md) | Query all derivatives exchanges with data (ID, name, open interest, etc.) |
| [/derivatives/exchanges/\{id}](https://docs.coingecko.com/reference/derivatives-exchanges-id.md) | Query derivatives exchange data by exchange ID |

### Public Treasury

| Endpoint | Description |
| - | - |
| [/entities/list](https://docs.coingecko.com/reference/entities-list.md) | Query all supported entities with entity ID, name, symbol, country, and FIGI |
| [/\{entity}/public\_treasury/\{coin\_id}](https://docs.coingecko.com/reference/companies-public-treasury.md) | Query public companies' and governments' crypto holdings by coin ID |
| [/public\_treasury/\{entity\_id}](https://docs.coingecko.com/reference/public-treasury-entity.md) | Query public companies' and governments' crypto holdings by entity ID |
| [/public\_treasury/\{entity\_id}/\{coin\_id} /holding\_chart](https://docs.coingecko.com/reference/public-treasury-entity-chart.md) | Historical crypto holdings chart by entity ID and coin ID |
| [/public\_treasury/\{entity\_id} /transaction\_history](https://docs.coingecko.com/reference/public-treasury-transaction-history.md) | Crypto transaction history by entity ID |

### NFTs

| Endpoint | Description |
| - | - |
| [/nfts/list](https://docs.coingecko.com/reference/nfts-list.md) | Query all supported NFTs with ID, contract address, name, asset platform ID and symbol |
| [/nfts/\{id}](https://docs.coingecko.com/reference/nfts-id.md) | Query NFT data (name, floor price, 24hr volume, etc.) by collection ID |
| [/nfts/\{asset\_platform\_id}/contract /\{contract\_address}](https://docs.coingecko.com/reference/nfts-contract-address.md) | Query NFT data by collection contract address and asset platform |
| [/nfts/markets](https://docs.coingecko.com/reference/nfts-markets.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Query all supported NFT collections with floor price, market cap, volume and market data |
| [/nfts/\{id}/market\_chart](https://docs.coingecko.com/reference/nfts-id-market-chart.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Historical NFT market data (floor price, market cap, 24hr volume) by collection ID |
| [/nfts/\{asset\_platform\_id}/contract /\{contract\_address}/market\_chart](https://docs.coingecko.com/reference/nfts-contract-address-market-chart.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Historical NFT market data by contract address |
| [/nfts/\{id}/tickers](https://docs.coingecko.com/reference/nfts-id-tickers.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Latest floor price and 24hr volume per NFT marketplace by collection ID |

### Trending

| Endpoint | Description |
| - | - |
| [/search/trending](https://docs.coingecko.com/reference/trending-search.md) | Query trending search coins, NFTs and categories in the last 24 hours |

### News & Insights

| Endpoint | Description |
| - | - |
| [/news](https://docs.coingecko.com/reference/news.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Query the latest crypto news and guides on Coingecko |
| [/insights](https://docs.coingecko.com/reference/insights.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Query the latest coin insights on Coingecko |

### Global

| Endpoint | Description |
| - | - |
| [/global](https://docs.coingecko.com/reference/crypto-global.md) | Query global crypto data (active cryptocurrencies, markets, total market cap, etc.) |
| [/global/decentralized\_finance\_defi](https://docs.coingecko.com/reference/global-defi.md) | Query top 100 global DeFi data (market cap, trading volume) |
| [/global/market\_cap\_chart](https://docs.coingecko.com/reference/global-market-cap-chart.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Historical global market cap and volume data |
| [/global/fear\_and\_greed\_chart](https://docs.coingecko.com/reference/global-fear-and-greed-chart.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Historical global fear and greed index data |

### Utility

| Endpoint | Description |
| - | - |
| [/exchange\_rates](https://docs.coingecko.com/reference/exchange-rates.md) | Query BTC exchange rates with other currencies |
| [/ping](https://docs.coingecko.com/reference/ping-server.md) | Check API server status |
| [/key](https://docs.coingecko.com/reference/api-usage.md) | Monitor account API usage (rate limits, credits, etc.) |

***

## Onchain

### Price

| Endpoint | Description |
| - | - |
| [/onchain/simple/networks/\{network} /token\_price/\{addresses}](https://docs.coingecko.com/reference/onchain-simple-price.md) | Token price by token contract addresses on a network |
| [/onchain/simple/token\_price/multi](https://docs.coingecko.com/reference/onchain-simple-price-multi.md) Enterprise (This endpoint is exclusively available to Enterprise plan.) | Token price by token contract addresses across networks |

### Search & ID Map

| Endpoint | Description |
| - | - |
| [/onchain/search/pools](https://docs.coingecko.com/reference/search-pools.md) | Search pools by pool address, token name, symbol, or contract address |
| [/onchain/networks](https://docs.coingecko.com/reference/networks-list.md) | All supported networks on GeckoTerminal |
| [/onchain/networks/\{network}/dexes](https://docs.coingecko.com/reference/dexes-list.md) | All supported DEXs by network |

### Pools

| Endpoint | Description |
| - | - |
| [/onchain/networks/\{network}/pools /\{address}](https://docs.coingecko.com/reference/pool-address.md) | Query specific pool by network and pool address |
| [/onchain/networks/\{network}/pools/multi /\{addresses}](https://docs.coingecko.com/reference/pools-addresses.md) | Query multiple pools by network and pool addresses |
| [/onchain/networks/\{network}/pools /\{pool\_address}/info](https://docs.coingecko.com/reference/pool-token-info-contract-address.md) | Pool metadata (token details, socials, etc.) by pool address |
| [/onchain/networks/\{network}/pools](https://docs.coingecko.com/reference/top-pools-network.md) | Top pools by network |
| [/onchain/networks/\{network}/dexes/\{dex} /pools](https://docs.coingecko.com/reference/top-pools-dex.md) | Top pools by network and DEX |
| [/onchain/networks/\{network}/tokens /\{token\_address}/pools](https://docs.coingecko.com/reference/top-pools-contract-address.md) | Top pools by token contract address |
| [/onchain/pools/megafilter](https://docs.coingecko.com/reference/pools-megafilter.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Query pools by various filters across all networks |

### New & Trending Pools

| Endpoint | Description |
| - | - |
| [/onchain/networks/new\_pools](https://docs.coingecko.com/reference/latest-pools-list.md) | Latest pools across all networks |
| [/onchain/networks/\{network}/new\_pools](https://docs.coingecko.com/reference/latest-pools-network.md) | Latest pools by network |
| [/onchain/networks/trending\_pools](https://docs.coingecko.com/reference/trending-pools-list.md) | Trending pools across all networks |
| [/onchain/networks/\{network} /trending\_pools](https://docs.coingecko.com/reference/trending-pools-network.md) | Trending pools by network |
| [/onchain/pools/trending\_search](https://docs.coingecko.com/reference/trending-search-pools.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Trending search pools across all networks |

### Tokens

| Endpoint | Description |
| - | - |
| [/onchain/networks/\{network}/tokens /\{address}](https://docs.coingecko.com/reference/token-data-contract-address.md) | Token data by token contract address on a network |
| [/onchain/networks/\{network}/tokens/multi /\{addresses}](https://docs.coingecko.com/reference/tokens-data-contract-addresses.md) | Multiple tokens data by token contract addresses on a network |
| [/onchain/tokens/multi](https://docs.coingecko.com/reference/tokens-data-contract-addresses-multi.md) Enterprise (This endpoint is exclusively available to Enterprise plan.) | Multiple tokens data by token contract addresses across networks |
| [/onchain/networks/\{network}/tokens /\{address}/info](https://docs.coingecko.com/reference/token-info-contract-address.md) | Token metadata (name, symbol, Coingecko ID, socials, etc.) by token contract address |
| [/onchain/tokens/info\_recently\_updated](https://docs.coingecko.com/reference/tokens-info-recent-updated.md) | 100 most recently updated tokens info across all networks |

### Charts

| Endpoint | Description |
| - | - |
| [/onchain/networks/\{network}/pools /\{pool\_address}/ohlcv/\{timeframe}](https://docs.coingecko.com/reference/pool-ohlcv-contract-address.md) | Pool OHLCV chart by pool address |
| [/onchain/networks/\{network}/tokens /\{token\_address}/ohlcv/\{timeframe}](https://docs.coingecko.com/reference/token-ohlcv-token-address.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Token OHLCV chart by token address |

### Trades & Liquidity Events

| Endpoint | Description |
| - | - |
| [/onchain/networks/\{network}/pools /\{pool\_address}/trades](https://docs.coingecko.com/reference/pool-trades-contract-address.md) | Trades by pool address |
| [/onchain/networks/\{network}/pools /\{pool\_address}/trades/range](https://docs.coingecko.com/reference/pool-trades-contract-address-range.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Trades within a time range by pool address |
| [/onchain/networks/\{network}/pools /\{pool\_address}/liquidity\_events](https://docs.coingecko.com/reference/pool-liquidity-events-contract-address.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Add and remove liquidity events by pool address |
| [/onchain/networks/\{network}/tokens /\{token\_address}/trades](https://docs.coingecko.com/reference/token-trades-contract-address.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Trades across all pools by token address |
| [/onchain/networks/\{network}/tokens /\{token\_address}/trades/range](https://docs.coingecko.com/reference/token-trades-contract-address-range.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Trades within a time range across all pools by token address |
| [/onchain/networks/\{network}/tokens /\{token\_address}/top\_traders](https://docs.coingecko.com/reference/top-token-traders-token-address.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Top token traders by token contract address |

### Wallets

| Endpoint | Description |
| - | - |
| [/onchain/wallets/\{address}/balances](https://docs.coingecko.com/reference/wallet-token-balances.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Query the token balances of a wallet address across networks |
| [/onchain/networks/\{network}/wallets /\{address}/transfers](https://docs.coingecko.com/reference/wallet-token-transfers.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Query the token transfers of a wallet address on a network |
| [/onchain/networks/\{network}/wallets /\{address}/trades](https://docs.coingecko.com/reference/wallet-trades.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Query the trades of a wallet address on a network |
| [/onchain/wallets/\{address}/pnl](https://docs.coingecko.com/reference/wallet-pnl.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Query the PnL of a wallet address across networks |

### Holders

| Endpoint | Description |
| - | - |
| [/onchain/networks/\{network}/tokens /\{address}/top\_holders](https://docs.coingecko.com/reference/top-token-holders-token-address.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Top token holders by token contract address |
| [/onchain/networks/\{network}/tokens /\{token\_address}/holders\_chart](https://docs.coingecko.com/reference/token-holders-chart-token-address.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Historical token holders chart by token contract address |

### Categories

| Endpoint | Description |
| - | - |
| [/onchain/categories](https://docs.coingecko.com/reference/categories-list.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Query all supported categories on GeckoTerminal |
| [/onchain/categories/\{category\_id} /pools](https://docs.coingecko.com/reference/pools-category.md) Analyst+ (This endpoint is only available to Analyst, Lite, Pro, and Enterprise plan.) | Query pools by category ID |

***

⚡ **Need real-time data streams?**\

Stream prices, trades, and OHLCV data with ultra-low latency via [WebSocket](https://docs.coingecko.com/websocket.md).

[![](https://mintcdn.com/coingecko/i9l2MT4etZGYjSx8/assets/images/wss-banner.png?fit=max\&auto=format\&n=i9l2MT4etZGYjSx8\&q=85\&s=549c74aa828375edbc51e3d52fd0d080)](https://docs.coingecko.com/websocket.md)

Requires [Basic plan & above](https://www.coingecko.com/en/api/pricing).


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.