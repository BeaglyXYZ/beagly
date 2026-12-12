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

# OnchainNewToken

> Real-time new onchain token and launchpad graduation events by network

### Notes

* Streams new onchain token addresses and launchpad graduations, filtered by network. Find network IDs via [Networks List](https://docs.coingecko.com/reference/networks-list.md).
* Each network counts as one subscription.
* `launchpad_new` covers launchpads supported by GeckoTerminal; tokens from other launchpads arrive as `dex_new`. `launchpad_graduated` covers bonding-curve launchpads only.
* `tn` and `tsy` may be `null` for brand-new tokens. Spam and NSFW tokens aren't filtered out.
* Use `ta` or `pa` to stream the token on the other onchain channels.

**Analyst Plan and Above**\
This channel is only available to **Analyst, Lite, Pro, and Enterprise** plan.\
[→ View pricing](https://www.coingecko.com/en/api/pricing)

**Update Frequency:**\
Pushed as each event happens: when a new token's first pool is indexed, or when a launchpad token graduates.

### Event Types

| `ty` | Fires when | `pa` | `fpa` |
| - | - | - | - |
| `launchpad_new` | A token's first pool is indexed, and that pool is a launchpad pool. | The launchpad pool. | `null` |
| `launchpad_graduated` | A launchpad token graduates. | The destination pool it migrated to, or `null` if not yet known. | The launchpad pool. |
| `dex_new` | A token's first pool is indexed, and that pool is a regular DEX pool. | The first pool. | `null` |

`launchpad_new` and `dex_new` fire once per token on each network. A launchpad token fires twice over its life: `launchpad_new` at launch, then `launchpad_graduated` when it graduates. New pools for an already-indexed token don't fire; use [New Pools List](https://docs.coingecko.com/reference/latest-pools-list.md) for those.

### Data Payload

| Key | Field | Type | Description | Example |
| - | - | - | - | - |
| `c` | `channel_type` | string | Channel type subscribed to. | `G4` |
| `ty` | `event_type` | string | `launchpad_new`, `launchpad_graduated` or `dex_new`. | `launchpad_new` |
| `n` | `network_id` | string | Blockchain network identifier. | `solana` |
| `ta` | `token_address` | string | Address of the new or graduated token. | `3Qr2PLuK...8ms6Cpump` |
| `tn` | `token_name` | string \| null | Token name. | `GIGACAT` |
| `tsy` | `token_symbol` | string \| null | Token symbol. | `GIGACAT` |
| `pa` | `pool_address` | string \| null | Pool address, depending on the event type (see [Event Types](#event-types)). | `DHjyhGJX...YsZaicU1nA` |
| `fpa` | `from_pool_address` | string \| null | Launchpad pool the token graduated from. `null` on `launchpad_new` and `dex_new`. | `BcpAmGwh...3uvStaV7` |
| `t` | `timestamp` | integer | UNIX timestamp (s) of pool creation on `launchpad_new` and `dex_new`, or of graduation on `launchpad_graduated`. | 1796616643 |

***

### 1. Establish Connection

```bash theme={null}
wss://stream.coingecko.com/v1?x_cg_pro_api_key=YOUR_KEY
```

> [!TIP]
>
> You can also pass the key as a header: `x-cg-pro-api-key: YOUR_KEY`

**Output:**

```json theme={null}
{
  "code": 3000,
  "message": "Connection established",
  "uuid": "YOUR_SESSION_ID"
}
```

```json theme={null}
{
  "type": "welcome",
  "sid": "YOUR_SESSION_ID"
}
```

***

### 2. Subscribe to OnchainNewToken

**Input:**

```json wrap theme={null}
{"command":"subscribe","identifier":"{\"channel\":\"OnchainNewToken\"}"}
```

**Output:**

```json theme={null}
{
  "type": "confirm_subscription",
  "identifier": "{\"channel\":\"OnchainNewToken\"}"
}
```

***

### 3. Stream New Tokens

**Input:**

```json wrap theme={null}
{"command":"message","identifier":"{\"channel\":\"OnchainNewToken\"}","data":"{\"network_ids\":[\"solana\",\"base\"],\"event_types\":[\"launchpad_new\",\"launchpad_graduated\",\"dex_new\"],\"action\":\"set_filter\"}"}
```

| Field | Type | Required | Description |
| - | - | - | - |
| `network_ids` | array of string | Yes | Network IDs to stream. |
| `event_types` | array of string | No | Any of `launchpad_new`, `launchpad_graduated`, `dex_new`. Default: all three. |
| `action` | string | Yes | `set_filter` |

Each `set_filter` replaces the whole filter. To change networks or event types, send `set_filter` again with the full list.

**Output:**

```json theme={null}
{
  "code": 2000,
  "message": "Subscription successful for solana,base"
}
```

**Streaming output:**

`launchpad_new`

```json theme={null}
{
  "c": "G4",
  "ty": "launchpad_new",
  "n": "solana",
  "ta": "3Qr2PLuK7tQpJ973RB25keVqNVv4iFRPyBq8ms6Cpump",
  "tn": "GIGACAT",
  "tsy": "GIGACAT",
  "pa": "DHjyhGJXGUsfaW2gLmr2c4Tadg9TAkv7wqYsZaicU1nA",
  "fpa": null,
  "t": 1796616643
}
```

`launchpad_graduated`

```json theme={null}
{
  "c": "G4",
  "ty": "launchpad_graduated",
  "n": "solana",
  "ta": "3Py1u2FKYbscebH4S4nGPKb3CD25NvfhpYNiNZReNQVi",
  "tn": "0xB00B5",
  "tsy": "0xB00B5",
  "pa": "Hw5TXSpFuoqFt8yzyh39gFmivHYr5JjYzkrxk5Zfxjp",
  "fpa": "BcpAmGwh7cbTpEUipQR9MBMwpoGETVAAeZVk3uvStaV7",
  "t": 1796616848
}
```

`dex_new`

```json theme={null}
{
  "c": "G4",
  "ty": "dex_new",
  "n": "base",
  "ta": "0x403b0f366dbb8dee6c13e8b8762378fae2f1a325",
  "tn": "World Bitcoin Reserve",
  "tsy": "WBR",
  "pa": "0xa2c2e356edeeab0b2a953d472a059875cdd0fed4da95fb65c604577221d09d29",
  "fpa": null,
  "t": 1796616795
}
```

> [!NOTE]
>
> Output keys may appear in any order.

***

### 4. Unsubscribe

**Unsubscribe from the channel:**

```json wrap theme={null}
{"command":"unsubscribe","identifier":"{\"channel\":\"OnchainNewToken\"}"}
```

***


## AsyncAPI

````yaml websocket/asyncapi.json onchainnewtoken
id: onchainnewtoken
title: Onchainnewtoken
description: Real-time new onchain token and launchpad graduation events by network
servers:
  - id: production
    protocol: wss
    host: stream.coingecko.com
    bindings: []
    variables: []
address: /v1
parameters: []
bindings: []
operations:
  - &ref_5
    id: subscribeToOnchainNewToken
    title: 'OnchainNewToken: Subscribe'
    description: To subscribe to the OnchainNewToken channel for receiving new token events
    type: receive
    messages:
      - &ref_8
        id: subscribe
        payload:
          - name: Subscribe to OnchainNewToken
            description: Subscribe to the OnchainNewToken channel
            type: object
            properties:
              - name: command
                type: string
                description: Subscription command
                enumValues:
                  - subscribe
                required: true
              - name: identifier
                type: string
                description: JSON string specifying the target channel
                required: true
        headers: []
        jsonPayloadSchema:
          type: object
          required:
            - command
            - identifier
          properties:
            command:
              type: string
              enum:
                - subscribe
              default: subscribe
              description: Subscription command
              x-parser-schema-id: <anonymous-schema-137>
            identifier:
              type: string
              default: '{"channel":"OnchainNewToken"}'
              description: JSON string specifying the target channel
              x-parser-schema-id: <anonymous-schema-138>
          x-parser-schema-id: <anonymous-schema-136>
        title: Subscribe to OnchainNewToken
        description: Subscribe to the OnchainNewToken channel
        example: |-
          {
            "command": "<string>",
            "identifier": "<string>"
          }
        bindings: []
        extensions:
          - id: x-parser-unique-object-id
            value: subscribe
    bindings: []
    extensions: &ref_0
      - id: x-parser-unique-object-id
        value: onchainnewtoken
  - &ref_6
    id: streamOnchainNewToken
    title: 'OnchainNewToken: Stream Data'
    description: To set which networks and event types to stream new token events for
    type: receive
    messages:
      - &ref_9
        id: stream
        payload:
          - name: Stream OnchainNewToken Data
            description: Set networks and event types to receive new token events for
            type: object
            properties:
              - name: command
                type: string
                description: Message command
                enumValues:
                  - message
                required: true
              - name: identifier
                type: string
                description: JSON string specifying the target channel
                required: true
              - name: data
                type: string
                description: >-
                  JSON string with network_ids array (required), event_types
                  array (optional: launchpad_new, launchpad_graduated, dex_new;
                  default all three) and action set_filter. Each set_filter
                  replaces the whole filter
                required: true
        headers: []
        jsonPayloadSchema:
          type: object
          required:
            - command
            - identifier
            - data
          properties:
            command:
              type: string
              enum:
                - message
              default: message
              description: Message command
              x-parser-schema-id: <anonymous-schema-140>
            identifier:
              type: string
              default: '{"channel":"OnchainNewToken"}'
              description: JSON string specifying the target channel
              x-parser-schema-id: <anonymous-schema-141>
            data:
              type: string
              default: >-
                {"network_ids":["solana","base"],"event_types":["launchpad_new","launchpad_graduated","dex_new"],"action":"set_filter"}
              example: >-
                {"network_ids":["solana","base"],"event_types":["launchpad_new","launchpad_graduated","dex_new"],"action":"set_filter"}
              description: >-
                JSON string with network_ids array (required), event_types array
                (optional: launchpad_new, launchpad_graduated, dex_new; default
                all three) and action set_filter. Each set_filter replaces the
                whole filter
              x-parser-schema-id: <anonymous-schema-142>
          x-parser-schema-id: <anonymous-schema-139>
        title: Stream OnchainNewToken Data
        description: Set networks and event types to receive new token events for
        example: |-
          {
            "command": "<string>",
            "identifier": "<string>",
            "data": "<string>"
          }
        bindings: []
        extensions:
          - id: x-parser-unique-object-id
            value: stream
    bindings: []
    extensions: *ref_0
  - &ref_7
    id: receiveOnchainNewTokenUpdates
    title: 'OnchainNewToken: Receive Updates'
    description: >-
      To receive the address of each new or graduated token, with its name,
      symbol and pool address
    type: send
    messages:
      - &ref_10
        id: update
        payload:
          - name: OnchainNewToken Update
            description: New or graduated token event from server
            type: object
            properties:
              - name: c
                type: string
                description: Channel type
                required: false
              - name: ty
                type: string
                description: Event type
                enumValues:
                  - launchpad_new
                  - launchpad_graduated
                  - dex_new
                required: false
              - name: 'n'
                type: string
                description: Network identifier
                required: false
              - name: ta
                type: string
                description: Address of the new or graduated token
                required: false
              - name: tn
                type: &ref_1
                  - string
                  - 'null'
                description: Token name, null until metadata is available
                required: false
              - name: tsy
                type: &ref_2
                  - string
                  - 'null'
                description: Token symbol, null until metadata is available
                required: false
              - name: pa
                type: &ref_3
                  - string
                  - 'null'
                description: >-
                  Pool address: the token's first pool on launchpad_new and
                  dex_new, the destination pool on launchpad_graduated (null if
                  not yet known)
                required: false
              - name: fpa
                type: &ref_4
                  - string
                  - 'null'
                description: >-
                  Launchpad pool the token graduated from, null on launchpad_new
                  and dex_new
                required: false
              - name: t
                type: integer
                description: >-
                  UNIX timestamp in seconds: pool creation time on launchpad_new
                  and dex_new, graduation time on launchpad_graduated
                required: false
        headers: []
        jsonPayloadSchema:
          type: object
          properties:
            c:
              type: string
              example: G4
              description: Channel type
              x-parser-schema-id: <anonymous-schema-144>
            ty:
              type: string
              enum:
                - launchpad_new
                - launchpad_graduated
                - dex_new
              example: launchpad_new
              description: Event type
              x-parser-schema-id: <anonymous-schema-145>
            'n':
              type: string
              example: solana
              description: Network identifier
              x-parser-schema-id: <anonymous-schema-146>
            ta:
              type: string
              example: 3Qr2PLuK7tQpJ973RB25keVqNVv4iFRPyBq8ms6Cpump
              description: Address of the new or graduated token
              x-parser-schema-id: <anonymous-schema-147>
            tn:
              type: *ref_1
              example: GIGACAT
              description: Token name, null until metadata is available
              x-parser-schema-id: <anonymous-schema-148>
            tsy:
              type: *ref_2
              example: GIGACAT
              description: Token symbol, null until metadata is available
              x-parser-schema-id: <anonymous-schema-149>
            pa:
              type: *ref_3
              example: DHjyhGJXGUsfaW2gLmr2c4Tadg9TAkv7wqYsZaicU1nA
              description: >-
                Pool address: the token's first pool on launchpad_new and
                dex_new, the destination pool on launchpad_graduated (null if
                not yet known)
              x-parser-schema-id: <anonymous-schema-150>
            fpa:
              type: *ref_4
              example: null
              description: >-
                Launchpad pool the token graduated from, null on launchpad_new
                and dex_new
              x-parser-schema-id: <anonymous-schema-151>
            t:
              type: integer
              example: 1796616643
              description: >-
                UNIX timestamp in seconds: pool creation time on launchpad_new
                and dex_new, graduation time on launchpad_graduated
              x-parser-schema-id: <anonymous-schema-152>
          x-parser-schema-id: <anonymous-schema-143>
        title: OnchainNewToken Update
        description: New or graduated token event from server
        example: |-
          {
            "c": "G4",
            "ty": "launchpad_new",
            "n": "solana",
            "ta": "3Qr2PLuK7tQpJ973RB25keVqNVv4iFRPyBq8ms6Cpump",
            "tn": "GIGACAT",
            "tsy": "GIGACAT",
            "pa": "DHjyhGJXGUsfaW2gLmr2c4Tadg9TAkv7wqYsZaicU1nA",
            "fpa": null,
            "t": 1796616643
          }
        bindings: []
        extensions:
          - id: x-parser-unique-object-id
            value: update
    bindings: []
    extensions: *ref_0
sendOperations:
  - *ref_5
  - *ref_6
receiveOperations:
  - *ref_7
sendMessages:
  - *ref_8
  - *ref_9
receiveMessages:
  - *ref_10
extensions:
  - id: x-parser-unique-object-id
    value: onchainnewtoken
securitySchemes:
  - id: cgApiKey
    name: x_cg_pro_api_key
    type: httpApiKey
    description: CoinGecko API key
    in: query
    extensions: []

````

This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.