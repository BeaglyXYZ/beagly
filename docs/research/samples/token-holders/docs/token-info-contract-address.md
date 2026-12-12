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

# Token Info by Token Address

> To query token metadata (name, symbol, Coingecko ID, image, socials, websites, description, etc.) based on a provided token contract address on a network

#### Notes

* Learn more about [GT Score](https://support.coingecko.com/hc/en-us/articles/38381394237593-What-is-GT-Score-How-is-GT-Score-calculated) and [GT Verified](https://support.coingecko.com/hc/en-us/articles/54413671274649-What-is-GT-Verified-Badge).
* `holders` data is currently in Beta, with ongoing improvements to coverage and update frequency.
  > [accordion] Supported networks
  >
  > | Chain | Network `id` |
  > | - | - |
  > | Solana | `solana` |
  > | Ethereum | `eth` |
  > | Base | `base` |
  > | BNB Chain | `bsc` |
  > | Polygon | `polygon_pos` |
  > | Arbitrum | `arbitrum` |
  > | Optimism | `optimism` |
  > | Avalanche | `avax` |
  > | Stable | `stable` |
  > | Robinhood | `robinhood` |
  > | Linea | `linea` |
  > | Arc | `arc` |
  > | Monad | `monad` |
  > | Unichain | `unichain` |
  > | ZkSync | `zksync` |
  > | World Chain | `world-chain` |
  > | HyperEVM | `hyperevm` |
  > | TON | `ton` |
  > | Sui | `sui-network` |
  > | Ronin | `ronin` |
  > | Bittensor | `bittensor` |
  * `distribution_percentage` is based on total supply and includes all wallet types (CEX, treasury, etc.):
    * Solana: `top_10`, `11_20`, `21_40`, `rest`
    * Other chains: `top_10`, `11_30`, `31_50`, `rest`
* Bonding curve tokens (non-graduated launchpad tokens) include a `launchpad_details` object with graduation status.
* `is_nsfw` flags tokens with NSFW names or symbols, useful for filtering them out of your app.

> [!WARNING]
>
> * Metadata (image, websites, description, socials) is unvetted unless the token is [GT Verified](https://support.coingecko.com/hc/en-us/articles/54413671274649-What-is-GT-Verified-Badge) (`gt_verified: true`) or reviewed by Coingecko.
> * For Coingecko-reviewed metadata, use [Coin Data by ID](https://docs.coingecko.com/reference/coins-id.md) or [Coin Data by Token Address](https://docs.coingecko.com/reference/coins-contract-address.md).

> [!TIP]
>
> For token market data (price, supply, volume), use [Token Data](https://docs.coingecko.com/reference/token-data-contract-address.md) instead.

**Cache / Update Frequency:**

#### SDK Examples

New to the SDK? Install and authenticate the `client` first:\

[TypeScript](https://docs.coingecko.com/docs/sdk-typescript.md) | [Python](https://docs.coingecko.com/docs/sdk-python.md)

```typescript TypeScript theme={null}
const response = await client.onchain.networks.tokens.info.get('Dfh5DzRgSvvCFDoYc2ciTkMrbDfRKybA4SoFbPmApump', {
  network: 'solana',
});

console.log(JSON.stringify(response, null, 2));
```

```python Python theme={null}
response = client.onchain.networks.tokens.info.get(
  "Dfh5DzRgSvvCFDoYc2ciTkMrbDfRKybA4SoFbPmApump",
  network="solana",
)

print(response.model_dump_json(indent=2))
```


## OpenAPI

````yaml openapi-specs/pro-api.json get /onchain/networks/{network}/tokens/{address}/info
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
  /onchain/networks/{network}/tokens/{address}/info:
    get:
      summary: Token Info by Token Address
      description: >-
        To query token metadata (name, symbol, CoinGecko ID, image, socials,
        websites, description, etc.) based on a provided token contract address
        on a network
      operationId: token-info-contract-address
      parameters:
        - name: network
          in: path
          required: true
          description: |-
            Network ID. 
            *refers to [`/onchain/networks`](/reference/networks-list).
          schema:
            type: string
            default: solana
        - name: address
          in: path
          required: true
          description: Token contract address.
          schema:
            type: string
            default: Dfh5DzRgSvvCFDoYc2ciTkMrbDfRKybA4SoFbPmApump
      responses:
        '200':
          description: Token info data
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/TokenInfo'
              example:
                data:
                  id: solana_8J69rbLTzWWgUJziFY8jeu5tDwEPBwUz4pKBMr5rpump
                  type: token
                  attributes:
                    address: 8J69rbLTzWWgUJziFY8jeu5tDwEPBwUz4pKBMr5rpump
                    name: Wojak
                    symbol: WOJAK
                    decimals: 6
                    image_url: >-
                      https://coin-images.coingecko.com/coins/images/70552/large/o6zl61yh9k32fu3rimuoe4sxlfeq.?1762469550
                    image:
                      thumb: >-
                        https://coin-images.coingecko.com/coins/images/70552/thumb/o6zl61yh9k32fu3rimuoe4sxlfeq.?1762469550
                      small: >-
                        https://coin-images.coingecko.com/coins/images/70552/small/o6zl61yh9k32fu3rimuoe4sxlfeq.?1762469550
                      large: >-
                        https://coin-images.coingecko.com/coins/images/70552/large/o6zl61yh9k32fu3rimuoe4sxlfeq.?1762469550
                    banner_image_url: >-
                      https://assets.geckoterminal.com/jqqvglmmbsvkrafnplr30mcp6783
                    coingecko_coin_id: wojak-4
                    websites:
                      - https://wojakmeme.fun
                    discord_url: null
                    farcaster_url: null
                    zora_url: null
                    telegram_handle: null
                    twitter_handle: wojakonx
                    description: Wojak aka Feels Guy - the biggest meme in crypto
                    gt_score: 72.74778837438193
                    gt_score_details:
                      pool: 77.143
                      transaction: 64
                      creation: 100
                      info: 100
                      holders: 81.25
                    gt_verified: true
                    categories:
                      - Pump Fun
                      - Wojak
                    gt_category_ids:
                      - pump-fun
                      - wojak
                    holders:
                      count: 19901
                      distribution_percentage:
                        top_10: '32.9547'
                        11_20: '7.1417'
                        21_40: '9.5026'
                        rest: '50.401'
                      last_updated: '2026-09-29T03:08:40Z'
                    mint_authority: 'no'
                    freeze_authority: 'no'
                    is_honeypot: unknown
                    is_nsfw: false
                    developer_address: J3k4T9XHhhAGrZ64ukcya19FApC8jf8xaTWwYJfjTR4p
                    developer_holding_percentage: '10.72'
                    launchpad_details:
                      graduation_percentage: 100
                      completed: true
                      completed_at: '2025-11-03T20:41:29.000Z'
                      migrated_destination_pool_address: FDrY5i5kuadZ1ik8gPS26qjj9Rw9mpufXMegGC2HNSP7
components:
  schemas:
    TokenInfo:
      type: object
      required:
        - data
      properties:
        data:
          $ref: '#/components/schemas/TokenInfoItem'
    TokenInfoItem:
      type: object
      required:
        - id
        - type
        - attributes
      properties:
        id:
          type: string
          description: Token identifier
        type:
          type: string
          description: Resource type
        attributes:
          type: object
          required:
            - address
            - name
            - symbol
            - decimals
            - image_url
            - image
            - banner_image_url
            - coingecko_coin_id
            - websites
            - discord_url
            - farcaster_url
            - zora_url
            - telegram_handle
            - twitter_handle
            - description
            - gt_score
            - gt_score_details
            - gt_verified
            - categories
            - gt_category_ids
            - holders
            - mint_authority
            - freeze_authority
            - is_honeypot
            - is_nsfw
            - developer_address
            - developer_holding_percentage
          properties:
            address:
              type: string
              description: Token contract address
            name:
              type: string
              description: Token name
            symbol:
              type: string
              description: Token symbol
            decimals:
              type: integer
              description: Token decimals
            image_url:
              type: string
              nullable: true
              description: Token image URL
            image:
              type: object
              description: Token image URLs in different sizes
              properties:
                thumb:
                  type: string
                small:
                  type: string
                large:
                  type: string
            banner_image_url:
              type: string
              nullable: true
              description: Token banner image URL
            coingecko_coin_id:
              type: string
              nullable: true
              description: CoinGecko coin ID
            websites:
              type: array
              description: Token websites
              items:
                type: string
            discord_url:
              type: string
              nullable: true
              description: Discord URL
            farcaster_url:
              type: string
              nullable: true
              description: Farcaster URL
            zora_url:
              type: string
              nullable: true
              description: Zora URL
            telegram_handle:
              type: string
              nullable: true
              description: Telegram handle
            twitter_handle:
              type: string
              nullable: true
              description: Twitter handle
            description:
              type: string
              nullable: true
              description: Token description
            gt_score:
              type: number
              description: GeckoTerminal trust score
            gt_score_details:
              type: object
              description: GeckoTerminal trust score breakdown
              properties:
                pool:
                  type: number
                transaction:
                  type: number
                creation:
                  type: number
                info:
                  type: number
                holders:
                  type: number
            gt_verified:
              type: boolean
              description: Whether the token is verified on GeckoTerminal
            categories:
              type: array
              description: Token categories
              items:
                type: string
            gt_category_ids:
              type: array
              description: GeckoTerminal category IDs
              items:
                type: string
            holders:
              type: object
              description: Token holder information
              properties:
                count:
                  type: integer
                  description: Number of holders
                distribution_percentage:
                  type: object
                  description: >-
                    Holder distribution percentage (keys vary by chain, e.g.
                    top_10, 11_30, 31_50, rest)
                  additionalProperties:
                    type: string
                last_updated:
                  type: string
                  description: Last updated timestamp
            mint_authority:
              type: string
              nullable: true
              description: Mint authority status
            freeze_authority:
              type: string
              nullable: true
              description: Freeze authority status
            is_honeypot:
              oneOf:
                - type: boolean
                - type: string
              description: Whether the token is a honeypot (boolean or 'unknown')
            is_nsfw:
              type: boolean
              description: >-
                Whether the token's name or symbol matches the GeckoTerminal
                NSFW keyword list
            developer_address:
              type: string
              nullable: true
              description: Developer wallet address
            developer_holding_percentage:
              type: string
              nullable: true
              description: Developer holding as a percentage of total supply
            launchpad_details:
              type: object
              description: Launchpad details for pump-style tokens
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