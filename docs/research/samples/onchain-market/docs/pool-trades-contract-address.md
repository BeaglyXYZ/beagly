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

# Trades by Pool Address

> To query the trades based on the provided pool address

#### Notes

* Paginate with `cursor` rather than a page number:
  * Pass `meta.next_cursor` back unchanged as `cursor` to fetch the next page.
  * `meta.next_cursor` is `null` on the last page.
* For an absolute date window instead of a relative lookback, consider [Trades within Time Range by Pool Address](https://docs.coingecko.com/reference/pool-trades-contract-address-range.md) (Analyst & above).

> [!WARNING]
>
> `trading_period`, `cursor` and `per_page` require [Analyst plan & above](https://www.coingecko.com/en/api/pricing). Without them, the endpoint returns the last 300 trades from the past 24 hours.

**Cache / Update Frequency:**

#### SDK Examples

New to the SDK? Install and authenticate the `client` first:\

[TypeScript](https://docs.coingecko.com/docs/sdk-typescript.md) | [Python](https://docs.coingecko.com/docs/sdk-python.md)

```typescript TypeScript theme={null}
const response = await client.onchain.networks.pools.trades.get('0x06da0fd433c1a5d7a4faa01111c044910a184553', {
  network: 'eth',
});

console.log(JSON.stringify(response, null, 2));
```

```python Python theme={null}
response = client.onchain.networks.pools.trades.get(
  "0x06da0fd433c1a5d7a4faa01111c044910a184553",
  network="eth",
)

print(response.model_dump_json(indent=2))
```


## OpenAPI

````yaml openapi-specs/pro-api.json get /onchain/networks/{network}/pools/{pool_address}/trades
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
  /onchain/networks/{network}/pools/{pool_address}/trades:
    get:
      summary: Trades by Pool Address
      description: To query the trades based on the provided pool address
      operationId: pool-trades-contract-address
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
        - name: pool_address
          in: path
          required: true
          description: Pool contract address.
          schema:
            type: string
            default: '0x06da0fd433c1a5d7a4faa01111c044910a184553'
        - name: trade_volume_in_usd_greater_than
          in: query
          required: false
          description: |-
            Filter trades by trade volume in USD greater than this value. 
            Default value: 0
          schema:
            type: number
        - name: token
          in: query
          required: false
          description: |-
            Return trades for token, use this to invert the chart. 
            Available values: `base`, `quote`, or token address. 
            Default: `base`
          schema:
            type: string
        - name: trading_period
          in: query
          required: false
          description: |-
            Lookback period for trades. 
            Default: `1d`
          schema:
            type: string
            enum:
              - 1d
              - 7d
              - 30d
        - name: include_anomalous
          in: query
          required: false
          description: |-
            Include trades flagged as anomalous. 
            Default: `false`
          schema:
            type: boolean
        - name: cursor
          in: query
          required: false
          description: >-
            Cursor from the previous response, passed back unchanged to fetch
            the next page.
          schema:
            type: string
        - name: per_page
          in: query
          required: false
          description: |-
            Total results per page. 
            Default value: 300 
            Valid values: 1...300
          schema:
            type: integer
      responses:
        '200':
          description: Trades from a pool
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/Trades'
              example:
                data:
                  - id: >-
                      eth_25191329_0x90a746e28f4db27b2595b8ac55ef999914ed09453d5924b1424b2c050fd053c3_99_1779941075
                    type: trade
                    attributes:
                      block_number: 25191329
                      tx_hash: >-
                        0x90a746e28f4db27b2595b8ac55ef999914ed09453d5924b1424b2c050fd053c3
                      tx_from_address: '0x0b0d1579b739b1996d28c53c4ff11e2c541a1188'
                      from_token_amount: '0.106968578509495'
                      to_token_amount: '211.331589'
                      price_from_in_currency_token: '1.0'
                      price_to_in_currency_token: '0.000506164643987487'
                      price_from_in_usd: '1976.18881048696'
                      price_to_in_usd: '1.00027690571219'
                      block_timestamp: '2026-05-28T04:04:11Z'
                      kind: buy
                      volume_in_usd: '211.39010792416'
                      from_token_address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'
                      to_token_address: '0xdac17f958d2ee523a2206206994597c13d831ec7'
                      is_anomalous: false
                  - id: >-
                      eth_25191103_0x8c7d19881344e94e69f69f44a3910a32183652b84156537ec23313bfa01ff054_804_1779938350
                    type: trade
                    attributes:
                      block_number: 25191103
                      tx_hash: >-
                        0x8c7d19881344e94e69f69f44a3910a32183652b84156537ec23313bfa01ff054
                      tx_from_address: '0x39b9a705f5aa2fdf315bf5cc8ecd71dc821f45b1'
                      from_token_amount: '192.459164'
                      to_token_amount: '0.096413761161719'
                      price_from_in_currency_token: '0.000500956977874636'
                      price_to_in_currency_token: '1.0'
                      price_from_in_usd: '0.992388076121959'
                      price_to_in_usd: '1980.98463531194'
                      block_timestamp: '2026-05-28T03:18:47Z'
                      kind: sell
                      volume_in_usd: '190.994179494001'
                      from_token_address: '0xdac17f958d2ee523a2206206994597c13d831ec7'
                      to_token_address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'
                      is_anomalous: false
                meta:
                  next_cursor: null
components:
  schemas:
    Trades:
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
            properties:
              id:
                type: string
                description: Trade identifier
              type:
                type: string
                description: Resource type
              attributes:
                type: object
                required:
                  - block_number
                  - tx_hash
                  - tx_from_address
                  - from_token_amount
                  - to_token_amount
                  - price_from_in_currency_token
                  - price_to_in_currency_token
                  - price_from_in_usd
                  - price_to_in_usd
                  - block_timestamp
                  - kind
                  - volume_in_usd
                  - from_token_address
                  - to_token_address
                  - is_anomalous
                properties:
                  block_number:
                    type: integer
                    description: Block number of the trade
                  tx_hash:
                    type: string
                    description: Transaction hash
                  tx_from_address:
                    type: string
                    description: Transaction sender address
                  from_token_amount:
                    type: string
                    description: Amount of token sent
                  to_token_amount:
                    type: string
                    description: Amount of token received
                  price_from_in_currency_token:
                    type: string
                    description: Price of from-token in currency token
                  price_to_in_currency_token:
                    type: string
                    description: Price of to-token in currency token
                  price_from_in_usd:
                    type: string
                    description: Price of from-token in USD
                  price_to_in_usd:
                    type: string
                    description: Price of to-token in USD
                  block_timestamp:
                    type: string
                    description: Block timestamp
                  kind:
                    type: string
                    description: Trade kind (buy or sell)
                  volume_in_usd:
                    type: string
                    description: Trade volume in USD
                  from_token_address:
                    type: string
                    description: From-token contract address
                  to_token_address:
                    type: string
                    description: To-token contract address
                  is_anomalous:
                    type: boolean
                    description: Whether the trade is flagged as anomalous
        meta:
          type: object
          required:
            - next_cursor
          properties:
            next_cursor:
              type: string
              nullable: true
              description: Cursor for the next page, null when there are no further pages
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