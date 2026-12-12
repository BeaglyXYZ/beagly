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

# New Pools by Network

> To query all the latest pools based on the provided network

#### Notes

* Includes pools created within the past 48 hours.
* Returns up to 20 pools per page. Use the `page` param to navigate more results. Pagination beyond 10 pages requires [Analyst plan or above](https://www.coingecko.com/en/api/pricing).
* Unverified token market cap returns `null` — the displayed value on GeckoTerminal may match FDV and might not be accurate.
* Use `include` to return related attributes under the top-level `included` key.

**Cache / Update Frequency:**<ul><li>(Paid API)</li><li>(Demo / Keyless API)</li></ul>

#### SDK Examples

New to the SDK? Install and authenticate the `client` first:\

[TypeScript](https://docs.coingecko.com/docs/sdk-typescript.md) | [Python](https://docs.coingecko.com/docs/sdk-python.md)

```typescript TypeScript theme={null}
const response = await client.onchain.networks.newPools.getNetwork('eth');

console.log(JSON.stringify(response, null, 2));
```

```python Python theme={null}
response = client.onchain.networks.new_pools.get_network("eth")

print(response.model_dump_json(indent=2))
```


## OpenAPI

````yaml openapi-specs/pro-api.json get /onchain/networks/{network}/new_pools
openapi: 3.0.0
info:
  title: CoinGecko Pro API
  version: 3.0.0
servers:
  - url: https://pro-api.coingecko.com/api/v3
security:
  - headerAuth: []
  - queryAuth: []
paths:
  /onchain/networks/{network}/new_pools:
    get:
      summary: New Pools by Network
      description: To query all the latest pools based on the provided network
      operationId: latest-pools-network
      parameters:
        - name: network
          in: path
          required: true
          description: |-
            Network ID. 
            *refers to [`/onchain/networks`](/reference/networks-list).
          schema:
            type: string
            default: eth
        - name: include
          in: query
          required: false
          description: |-
            Attributes to include, comma-separated if more than one. 
            Available values: `base_token`, `quote_token`, `dex`
          schema:
            type: string
        - name: page
          in: query
          required: false
          description: |-
            Page through results. 
            Default value: 1
          schema:
            type: integer
        - name: include_gt_community_data
          in: query
          required: false
          description: >-
            Include GeckoTerminal community data (sentiment votes, suspicious
            reports). 

            Default: `false`
          schema:
            type: boolean
      responses:
        '200':
          description: Latest pools on a network
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/Pool'
              example:
                data:
                  - id: >-
                      eth_0x4b025567ef3e47e7c6f091ba2e224d250eaeedadfddcee292c5281f632fbea07
                    type: pool
                    attributes:
                      base_token_price_usd: '0.0000462785114387554'
                      base_token_price_native_currency: '0.0000000194777059991249'
                      quote_token_price_usd: '2064.36505232757'
                      quote_token_price_native_currency: '1.0'
                      base_token_price_quote_token: '0.000000019477706'
                      quote_token_price_base_token: '51340748.2403178'
                      address: >-
                        0x4b025567ef3e47e7c6f091ba2e224d250eaeedadfddcee292c5281f632fbea07
                      name: GOSLINGS / ETH 1%
                      pool_created_at: '2026-05-27T15:05:59Z'
                      fdv_usd: '46060.39188'
                      market_cap_usd: null
                      price_change_percentage:
                        m5: '46.095'
                        m15: '46.095'
                        m30: '46.095'
                        h1: '46.095'
                        h6: '46.095'
                        h24: '46.095'
                      transactions:
                        m5:
                          buys: 5
                          sells: 1
                          buyers: 5
                          sellers: 1
                        m15:
                          buys: 5
                          sells: 1
                          buyers: 5
                          sellers: 1
                        m30:
                          buys: 5
                          sells: 1
                          buyers: 5
                          sellers: 1
                        h1:
                          buys: 5
                          sells: 1
                          buyers: 5
                          sellers: 1
                        h6:
                          buys: 5
                          sells: 1
                          buyers: 5
                          sellers: 1
                        h24:
                          buys: 5
                          sells: 1
                          buyers: 5
                          sellers: 1
                      volume_usd:
                        m5: '1522.0126601069'
                        m15: '1522.0126601069'
                        m30: '1522.0126601069'
                        h1: '1522.0126601069'
                        h6: '1522.0126601069'
                        h24: '1522.0126601069'
                      reserve_in_usd: '-97.3671492356286'
                      sentiment_vote_positive_percentage: 0
                      sentiment_vote_negative_percentage: 0
                      community_sus_report: 0
                    relationships:
                      base_token:
                        data:
                          id: eth_0xd4c24d1172813702439ab03b914a7c6e1c65b110
                          type: token
                      quote_token:
                        data:
                          id: eth_0x0000000000000000000000000000000000000000
                          type: token
                      dex:
                        data:
                          id: uniswap-v4-ethereum
                          type: dex
                included:
                  - id: eth_0xd4c24d1172813702439ab03b914a7c6e1c65b110
                    type: token
                    attributes:
                      address: '0xd4c24d1172813702439ab03b914a7c6e1c65b110'
                      name: Justice for Goslings
                      symbol: GOSLINGS
                      decimals: 18
                      image_url: null
                      coingecko_coin_id: null
                  - id: eth_0x0000000000000000000000000000000000000000
                    type: token
                    attributes:
                      address: '0x0000000000000000000000000000000000000000'
                      name: Ether
                      symbol: ETH
                      decimals: 18
                      image_url: null
                      coingecko_coin_id: null
                  - id: uniswap-v4-ethereum
                    type: dex
                    attributes:
                      name: Uniswap V4 (Ethereum)
components:
  schemas:
    Pool:
      type: object
      required:
        - data
      properties:
        data:
          type: array
          items:
            type: object
            required:
              - id
              - type
              - attributes
              - relationships
            properties:
              id:
                type: string
                description: Pool identifier
              type:
                type: string
                description: Resource type
              attributes:
                type: object
                required:
                  - base_token_price_usd
                  - base_token_price_native_currency
                  - quote_token_price_usd
                  - quote_token_price_native_currency
                  - base_token_price_quote_token
                  - quote_token_price_base_token
                  - address
                  - name
                  - pool_created_at
                  - fdv_usd
                  - market_cap_usd
                  - price_change_percentage
                  - transactions
                  - volume_usd
                  - reserve_in_usd
                properties:
                  base_token_price_usd:
                    type: string
                    description: Base token price in USD
                  base_token_price_native_currency:
                    type: string
                    nullable: true
                    description: Base token price in native currency
                  quote_token_price_usd:
                    type: string
                    description: Quote token price in USD
                  quote_token_price_native_currency:
                    type: string
                    nullable: true
                    description: Quote token price in native currency
                  base_token_price_quote_token:
                    type: string
                    nullable: true
                    description: Base token price in quote token
                  quote_token_price_base_token:
                    type: string
                    nullable: true
                    description: Quote token price in base token
                  address:
                    type: string
                    description: Pool contract address
                  name:
                    type: string
                    description: Pool name
                  pool_created_at:
                    type: string
                    description: Pool creation timestamp
                  fdv_usd:
                    type: string
                    nullable: true
                    description: Fully diluted valuation in USD
                  market_cap_usd:
                    type: string
                    nullable: true
                    description: Market cap in USD
                  price_change_percentage:
                    type: object
                    description: Price change percentage over various timeframes
                    properties:
                      m5:
                        type: string
                      m15:
                        type: string
                      m30:
                        type: string
                      h1:
                        type: string
                      h6:
                        type: string
                      h24:
                        type: string
                  transactions:
                    type: object
                    description: Transaction counts over various timeframes
                    properties:
                      m5:
                        type: object
                        properties:
                          buys:
                            type: integer
                          sells:
                            type: integer
                          buyers:
                            type: integer
                          sellers:
                            type: integer
                      m15:
                        type: object
                        properties:
                          buys:
                            type: integer
                          sells:
                            type: integer
                          buyers:
                            type: integer
                          sellers:
                            type: integer
                      m30:
                        type: object
                        properties:
                          buys:
                            type: integer
                          sells:
                            type: integer
                          buyers:
                            type: integer
                          sellers:
                            type: integer
                      h1:
                        type: object
                        properties:
                          buys:
                            type: integer
                          sells:
                            type: integer
                          buyers:
                            type: integer
                          sellers:
                            type: integer
                      h6:
                        type: object
                        properties:
                          buys:
                            type: integer
                          sells:
                            type: integer
                          buyers:
                            type: integer
                          sellers:
                            type: integer
                      h24:
                        type: object
                        properties:
                          buys:
                            type: integer
                          sells:
                            type: integer
                          buyers:
                            type: integer
                          sellers:
                            type: integer
                  volume_usd:
                    type: object
                    description: Volume in USD over various timeframes
                    properties:
                      m5:
                        type: string
                      m15:
                        type: string
                      m30:
                        type: string
                      h1:
                        type: string
                      h6:
                        type: string
                      h24:
                        type: string
                  reserve_in_usd:
                    type: string
                    nullable: true
                    description: Total reserve in USD
                  token_price_usd:
                    type: string
                    description: >-
                      Price of the queried token in USD, present when querying
                      pools by token address
                  sentiment_vote_positive_percentage:
                    type: number
                    description: GeckoTerminal community positive sentiment vote percentage
                  sentiment_vote_negative_percentage:
                    type: number
                    description: GeckoTerminal community negative sentiment vote percentage
                  community_sus_report:
                    type: integer
                    description: GeckoTerminal community suspicious reports count
              relationships:
                type: object
                description: Related resources
                properties:
                  base_token:
                    type: object
                    properties:
                      data:
                        type: object
                        properties:
                          id:
                            type: string
                          type:
                            type: string
                  quote_token:
                    type: object
                    properties:
                      data:
                        type: object
                        properties:
                          id:
                            type: string
                          type:
                            type: string
                  network:
                    type: object
                    properties:
                      data:
                        type: object
                        properties:
                          id:
                            type: string
                          type:
                            type: string
                  dex:
                    type: object
                    properties:
                      data:
                        type: object
                        properties:
                          id:
                            type: string
                          type:
                            type: string
        included:
          type: array
          description: >-
            Included related resources, present when include parameter is
            specified
          items:
            type: object
            properties:
              id:
                type: string
              type:
                type: string
              attributes:
                type: object
                properties:
                  address:
                    type: string
                  name:
                    type: string
                  symbol:
                    type: string
                  decimals:
                    type: integer
                  image_url:
                    type: string
                    nullable: true
                  coingecko_coin_id:
                    type: string
                    nullable: true
                  coingecko_asset_platform_id:
                    type: string
  securitySchemes:
    headerAuth:
      type: apiKey
      in: header
      name: x-cg-pro-api-key
      description: >-
        Learn how to [set up your API
        key](https://docs.coingecko.com/docs/setting-up-your-api-key)
    queryAuth:
      type: apiKey
      in: query
      name: x_cg_pro_api_key
      description: >-
        Learn how to [set up your API
        key](https://docs.coingecko.com/docs/setting-up-your-api-key)

````

This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.