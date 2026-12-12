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

# Coin Insights

> To query the latest coin insights on Coingecko

#### Notes

* Find a coin's API ID on its [Coingecko](https://www.coingecko.com) page, via [Coins List](https://docs.coingecko.com/reference/coins-list.md), or this [Google Sheet](https://docs.google.com/spreadsheets/d/1wTTuxXt8n9q7C4NDXqQpI3wpKu1_5bGVmP9Xz0XGSyU/edit?usp=sharing).
* Without `coin_id`, returns all latest insights on any coins on Coingecko.
* `page` supports up to 20 pages, and `per_page` supports up to 20 results per page.
* Use `from` and `to` to filter insights by date range (ISO date string `YYYY-MM-DD`).

**Analyst Plan and Above**
This endpoint is only available to **Analyst, Lite, Pro, and Enterprise** plan.
[→ View pricing](https://www.coingecko.com/en/api/pricing)

**Cache / Update Frequency:**

#### SDK Examples

New to the SDK? Install and authenticate the `client` first:\

[TypeScript](https://docs.coingecko.com/docs/sdk-typescript.md) | [Python](https://docs.coingecko.com/docs/sdk-python.md)

```typescript TypeScript theme={null}
const response = await client.insights.get();

console.log(JSON.stringify(response, null, 2));
```

```python Python theme={null}
response = client.insights.get()

print(response)
```


## OpenAPI

````yaml openapi-specs/pro-api.json get /insights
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
  /insights:
    get:
      summary: Coin Insights
      description: To query the latest coin insights on CoinGecko
      operationId: insights
      parameters:
        - name: page
          in: query
          required: false
          description: |-
            Page through results. 
            Default value: 1 
            Valid values: 1...20
          schema:
            type: integer
        - name: per_page
          in: query
          required: false
          description: |-
            Total results per page. 
            Default value: 10 
            Valid values: 1...20
          schema:
            type: integer
        - name: coin_id
          in: query
          required: false
          description: |-
            Filter insights by coin ID. 
            *refers to [`/coins/list`](/reference/coins-list).
          schema:
            type: string
        - name: from
          in: query
          required: false
          description: Starting date in ISO date string (`YYYY-MM-DD`).
          schema:
            type: string
        - name: to
          in: query
          required: false
          description: Ending date in ISO date string (`YYYY-MM-DD`).
          schema:
            type: string
      responses:
        '200':
          description: List of latest coin insights
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/Insights'
              example:
                - title: >-
                    Solana Experiences Surge in Memecoin Launches and
                    Impersonation Scams
                  description: >-
                    Solana's network is seeing a rise in memecoin launches and
                    rapid pumps. However, this speculative activity is
                    accompanied by impersonation scams, posing risks to the
                    ecosystem.
                  related_coin_ids:
                    - wrapped-solana
                  posted_at: '2026-06-15T03:56:19.514666Z'
                - title: >-
                    Solana Sees Rising Tokenized Asset Volumes and Institutional
                    RWA Products
                  description: >-
                    Blockworks data indicates growing tokenized-asset volumes on
                    Solana across various categories. Institutional products,
                    like OnRe's dollar/reinsurance-backed offering, are
                    emerging, increasing RWA activity.
                  related_coin_ids:
                    - wrapped-solana
                  posted_at: '2026-06-15T03:56:19.486886Z'
components:
  schemas:
    Insights:
      type: array
      items:
        type: object
        required:
          - title
          - description
          - related_coin_ids
          - posted_at
        properties:
          title:
            type: string
            description: Insight title
          description:
            type: string
            description: Insight description
          related_coin_ids:
            type: array
            description: Related coin IDs
            items:
              type: string
          posted_at:
            type: string
            description: Insight posted timestamp in ISO 8601 format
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