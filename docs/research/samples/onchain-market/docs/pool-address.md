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

# Specific Pool Data by Pool Address

> To query the specific pool based on the provided network and pool address

#### Notes

* Addresses not found in GeckoTerminal will be ignored.
* Unverified token market cap returns `null` — the displayed value on GeckoTerminal may match FDV and might not be accurate. Verified market cap is sourced from Coingecko and may exceed FDV if it includes tokens on other networks.
* Use `include` to return related attributes under the top-level `included` key.
* `locked_liquidity_percentage` is updated daily.
* Set `include_composition=true` to surface the balance and liquidity value of base and quote tokens.
* Bonding curve pools (e.g. non-graduated launchpad pools) return a `launchpad_details` object with graduation status and migration details.
* `unique_traders` in `transactions` counts each wallet once, even if it both bought and sold, so it can be lower than `buyers` + `sellers`.

**Cache / Update Frequency:**<ul><li>(Paid API)</li><li>(Demo / Keyless API)</li></ul>

#### SDK Examples

New to the SDK? Install and authenticate the `client` first:\

[TypeScript](https://docs.coingecko.com/docs/sdk-typescript.md) | [Python](https://docs.coingecko.com/docs/sdk-python.md)

```typescript TypeScript theme={null}
const response = await client.onchain.networks.pools.getAddress('0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640', {
  network: 'eth',
});

console.log(JSON.stringify(response, null, 2));
```

```python Python theme={null}
response = client.onchain.networks.pools.get_address(
  "0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640",
  network="eth",
)

print(response.model_dump_json(indent=2))
```


## OpenAPI

````yaml openapi-specs/pro-api.json get /onchain/networks/{network}/pools/{address}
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
  /onchain/networks/{network}/pools/{address}:
    get:
      summary: Specific Pool Data by Pool Address
      description: >-
        To query the specific pool based on the provided network and pool
        address
      operationId: pool-address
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
        - name: address
          in: path
          required: true
          description: Pool address.
          schema:
            type: string
            default: '0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640'
        - name: include
          in: query
          required: false
          description: |-
            Attributes to include, comma-separated if more than one. 
            Available values: `base_token`, `quote_token`, `dex`
          schema:
            type: string
        - name: include_volume_breakdown
          in: query
          required: false
          description: |-
            Include volume breakdown. 
            Default: `false`
          schema:
            type: boolean
        - name: include_composition
          in: query
          required: false
          description: |-
            Include pool composition. 
            Default: `false`
          schema:
            type: boolean
      responses:
        '200':
          description: Specific pool data
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/PoolAddressData'
              example:
                data:
                  id: solana_HUN4vy89LqLHWjqt4pLH9rhp5vDUJsAFVA5zhxRo15fV
                  type: pool
                  attributes:
                    base_token_price_usd: >-
                      0.0000163982437483064771772377881964738045805120182287899686435405784
                    base_token_price_native_currency: '0.000000266383512920133'
                    quote_token_price_usd: >-
                      47204.745956774678413613634807487329574849193057920673164875082
                    quote_token_price_native_currency: '766.823950629877'
                    base_token_price_quote_token: '0.0000000003473854888'
                    quote_token_price_base_token: '2878646438.07662'
                    address: HUN4vy89LqLHWjqt4pLH9rhp5vDUJsAFVA5zhxRo15fV
                    name: ALPACAS / WBTC
                    pool_name: ALPACAS / WBTC
                    pool_fee_percentage: null
                    pool_created_at: '2026-12-07T02:33:12Z'
                    fdv_usd: '16398.24375'
                    market_cap_usd: null
                    price_change_percentage:
                      m5: '21.647'
                      m15: '21.349'
                      m30: '35.029'
                      h1: '167.382'
                      h6: '430.329'
                      h24: '430.329'
                    transactions:
                      m5:
                        buys: 99
                        sells: 44
                        buyers: 50
                        sellers: 41
                        unique_traders: 73
                      m15:
                        buys: 175
                        sells: 115
                        buyers: 84
                        sellers: 87
                        unique_traders: 126
                      m30:
                        buys: 491
                        sells: 328
                        buyers: 222
                        sellers: 200
                        unique_traders: 281
                      h1:
                        buys: 2259
                        sells: 1345
                        buyers: 827
                        sellers: 659
                        unique_traders: 858
                      h6:
                        buys: 2746
                        sells: 1689
                        buyers: 1018
                        sellers: 821
                        unique_traders: 1040
                      h24:
                        buys: 2746
                        sells: 1689
                        buyers: 1018
                        sellers: 821
                        unique_traders: 1040
                    volume_usd:
                      m5: '4517.8236885574'
                      m15: '9191.274495674'
                      m30: '26238.460991383'
                      h1: '118656.428148587'
                      h6: '143935.273709626'
                      h24: '143935.273709626'
                    reserve_in_usd: '6838.7966'
                    locked_liquidity_percentage: '100.0'
                    launchpad_details:
                      graduation_percentage: 80.1
                      completed: false
                      completed_at: null
                      migrated_destination_pool_address: null
                  relationships:
                    base_token:
                      data:
                        id: solana_HQxsNzxryyZTCGXeVRqc1udXXYgDRHssk19VZWQBS5pS
                        type: token
                    quote_token:
                      data:
                        id: solana_3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh
                        type: token
                    dex:
                      data:
                        id: pump-fun
                        type: dex
components:
  schemas:
    PoolAddressData:
      type: object
      required:
        - data
      properties:
        data:
          $ref: '#/components/schemas/PoolAddressItem'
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
                  coingecko_coin_id:
                    type: string
                    nullable: true
    PoolAddressItem:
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
            - pool_name
            - pool_fee_percentage
            - pool_created_at
            - fdv_usd
            - market_cap_usd
            - price_change_percentage
            - transactions
            - volume_usd
            - reserve_in_usd
            - locked_liquidity_percentage
          properties:
            base_token_price_usd:
              type: string
              description: Base token price in USD
            base_token_price_native_currency:
              type: string
              description: Base token price in native currency
            base_token_balance:
              type: string
              description: Base token balance in pool
            base_token_liquidity_usd:
              type: string
              description: Base token liquidity in USD
            quote_token_price_usd:
              type: string
              description: Quote token price in USD
            quote_token_price_native_currency:
              type: string
              description: Quote token price in native currency
            quote_token_balance:
              type: string
              description: Quote token balance in pool
            quote_token_liquidity_usd:
              type: string
              description: Quote token liquidity in USD
            base_token_price_quote_token:
              type: string
              description: Base token price in quote token
            quote_token_price_base_token:
              type: string
              description: Quote token price in base token
            address:
              type: string
              description: Pool contract address
            name:
              type: string
              description: Pool name with fee tier
            pool_name:
              type: string
              description: Pool name without fee tier
            pool_fee_percentage:
              type: string
              nullable: true
              description: Pool fee percentage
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
                    unique_traders:
                      type: integer
                      nullable: true
                      description: >-
                        Number of unique wallets that bought or sold within the
                        timeframe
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
                    unique_traders:
                      type: integer
                      nullable: true
                      description: >-
                        Number of unique wallets that bought or sold within the
                        timeframe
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
                    unique_traders:
                      type: integer
                      nullable: true
                      description: >-
                        Number of unique wallets that bought or sold within the
                        timeframe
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
                    unique_traders:
                      type: integer
                      nullable: true
                      description: >-
                        Number of unique wallets that bought or sold within the
                        timeframe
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
                    unique_traders:
                      type: integer
                      nullable: true
                      description: >-
                        Number of unique wallets that bought or sold within the
                        timeframe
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
                    unique_traders:
                      type: integer
                      nullable: true
                      description: >-
                        Number of unique wallets that bought or sold within the
                        timeframe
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
            net_buy_volume_usd:
              type: object
              description: Net buy volume in USD over various timeframes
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
            buy_volume_usd:
              type: object
              description: Buy volume in USD over various timeframes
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
            sell_volume_usd:
              type: object
              description: Sell volume in USD over various timeframes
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
              description: Total reserve in USD
            locked_liquidity_percentage:
              type: string
              nullable: true
              description: Locked liquidity percentage
            launchpad_details:
              type: object
              description: Launchpad details for bonding curve pools
              properties:
                graduation_percentage:
                  type: number
                completed:
                  type: boolean
                completed_at:
                  type: string
                  nullable: true
                migrated_destination_pool_address:
                  type: string
                  nullable: true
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