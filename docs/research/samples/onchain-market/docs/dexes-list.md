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

# DEXs List by Network

> To query all the supported decentralized exchanges (DEXs) based on the provided network on GeckoTerminal

> [!TIP]
>
> Use this endpoint to get DEX IDs for other endpoints that require a `dex` parameter.

**Cache / Update Frequency:**

#### SDK Examples

New to the SDK? Install and authenticate the `client` first:\

[TypeScript](https://docs.coingecko.com/docs/sdk-typescript.md) | [Python](https://docs.coingecko.com/docs/sdk-python.md)

```typescript TypeScript theme={null}
const response = await client.onchain.networks.dexes.get('eth');

console.log(JSON.stringify(response, null, 2));
```

```python Python theme={null}
response = client.onchain.networks.dexes.get("eth")

print(response.model_dump_json(indent=2))
```


## OpenAPI

````yaml openapi-specs/pro-api.json get /onchain/networks/{network}/dexes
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
  /onchain/networks/{network}/dexes:
    get:
      summary: DEXs List by Network
      description: >-
        To query all the supported decentralized exchanges (DEXs) based on the
        provided network on GeckoTerminal
      operationId: dexes-list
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
        - name: page
          in: query
          required: false
          description: |-
            Page through results. 
            Default value: 1
          schema:
            type: integer
      responses:
        '200':
          description: List of supported DEXs on a network
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/DexesList'
              example:
                data:
                  - id: uniswap_v2
                    type: dex
                    attributes:
                      name: Uniswap V2
                  - id: sushiswap
                    type: dex
                    attributes:
                      name: SushiSwap
components:
  schemas:
    DexesList:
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
                description: DEX identifier
              type:
                type: string
                description: Resource type
              attributes:
                type: object
                required:
                  - name
                properties:
                  name:
                    type: string
                    description: DEX name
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