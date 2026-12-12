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

# Crypto News

> To query the latest crypto news and guides on Coingecko

#### Notes

* Without `coin_id`, returns all latest news as seen on [Coingecko News](https://www.coingecko.com/en/news) (news only, no guides).
* With `coin_id`, returns both news and guides by default (`type=all`). Use `type` to filter by news or guides only.
* Pagination: `page` supports up to 20, `per_page` up to 20 — maximum 400 articles total.

**Analyst Plan and Above**
This endpoint is only available to **Analyst, Lite, Pro, and Enterprise** plan.
[→ View pricing](https://www.coingecko.com/en/api/pricing)

**Cache / Update Frequency:**

#### SDK Examples

New to the SDK? Install and authenticate the `client` first:\

[TypeScript](https://docs.coingecko.com/docs/sdk-typescript.md) | [Python](https://docs.coingecko.com/docs/sdk-python.md)

```typescript TypeScript theme={null}
const response = await client.news.get();

console.log(JSON.stringify(response, null, 2));
```

```python Python theme={null}
response = client.news.get()

print(response)
```


## OpenAPI

````yaml openapi-specs/pro-api.json get /news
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
  /news:
    get:
      summary: Crypto News
      description: To query the latest crypto news and guides on CoinGecko
      operationId: news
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
            Filter news by coin ID. 
            *refers to [`/coins/list`](/reference/coins-list).
          schema:
            type: string
        - name: language
          in: query
          required: false
          description: |-
            Filter news by language. 
            Default: `en`
          schema:
            type: string
            enum:
              - en
              - ru
              - de
              - pl
              - es
              - vi
              - fr
              - pt
              - ar
              - bg
              - cs
              - da
              - el
              - fi
              - he
              - hi
              - hr
              - hu
              - id
              - it
              - ja
              - ko
              - lt
              - nl
              - 'no'
              - ro
              - sk
              - sl
              - sv
              - th
              - tr
              - uk
              - zh
              - zh-tw
        - name: type
          in: query
          required: false
          description: >-
            Filter news by type. 

            Default: `all` 

            Note: `guides` filter is only applicable if `coin_id` is specified
            and valid.
          schema:
            type: string
            enum:
              - all
              - news
              - guides
      responses:
        '200':
          description: List of latest crypto news
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/News'
              example:
                - title: >-
                    European Union debates limits on Big Tech access to cloud
                    tenders
                  url: https://cryptobriefing.com/eu-big-tech-cloud-tender-limits/
                  image: >-
                    https://assets.coingecko.com/articles/images/107301317/large/open-uri20260527-7-l3llje.?1779877857
                  author: Editorial Team
                  posted_at: '2026-05-27T10:27:57Z'
                  type: news
                  source_name: Crypto Briefing
                  related_coin_ids:
                    - could
                    - union-2
                - title: Implied Volatility and IV Crush in Bitcoin Options Explained
                  url: >-
                    https://www.coingecko.com/learn/implied-volatility-iv-crush-bitcoin-options
                  image: >-
                    https://coin-images.coingecko.com/posts/images/102135679/large/Implied_Volatility_Options.png?1779696471
                  author: Hans Be
                  posted_at: '2026-05-25T13:08:37Z'
                  type: guide
                  source_name: CoinGecko
                  related_coin_ids:
                    - bitcoin
                    - ethereum
components:
  schemas:
    News:
      type: array
      items:
        type: object
        required:
          - title
          - url
          - image
          - author
          - posted_at
          - type
          - source_name
          - related_coin_ids
        properties:
          title:
            type: string
            description: News article title
          url:
            type: string
            description: News article URL
          image:
            type: string
            description: News article image URL
          author:
            type: string
            description: News article author
          posted_at:
            type: string
            description: News article published timestamp in ISO 8601 format
          type:
            type: string
            description: News article type
            enum:
              - news
              - guide
          source_name:
            type: string
            description: News article source name
          related_coin_ids:
            type: array
            description: Related coin IDs
            items:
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